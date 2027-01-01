import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { chromium } from 'playwright-core';

/** Open every context as a visitor who has seen the multiblock guide, which covers the item list. */
function skipGuide(browser) {
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (options) => {
    const context = await newContext(options);
    await context.addInitScript(() => {
      localStorage.setItem('gtnh-multiblocks-discovered', '1');
      localStorage.setItem('gtnh-finder-2-discovered', '1');
    });
    return context;
  };
  return browser;
}

/**
 * Chrome with an empty profile tries to sign in to Windows without a password, to learn whether
 * the user has one. A few starts lock the user's account. It doesn't try if its profile says that
 * it has looked since the password last changed.
 */
const LOOKED_FOR_PASSWORD = {
  password_manager: { os_password_blank: false, os_password_last_changed: String(2n ** 62n) },
};

/** A request that a route still answers while its page closes would crash the check. */
const stopRoutes = (context) => context.unrouteAll({ behavior: 'ignoreErrors' });

async function launch(options) {
  const profile = await mkdtemp(join(tmpdir(), 'gtnh-browser-check-'));
  const remove = () =>
    rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  try {
    await writeFile(join(profile, 'Local State'), JSON.stringify(LOOKED_FOR_PASSWORD));
    const context = await chromium.launchPersistentContext(profile, options);
    const browser = context.browser();
    const close = browser.close.bind(browser);
    browser.close = async () => {
      await Promise.all(browser.contexts().map(stopRoutes));
      await close();
      await remove();
    };
    return browser;
  } catch (error) {
    await remove();
    throw error;
  }
}

/**
 * Playwright's own Chromium when it is installed, otherwise Chrome or Edge.
 * With `guided`, visitors get the guides.
 */
export async function launchBrowser({ guided = false, ...options } = {}) {
  const failures = [];
  for (const channel of [undefined, 'chrome', 'msedge'])
    try {
      const browser = await launch({ headless: true, channel, ...options });
      return guided ? browser : skipGuide(browser);
    } catch (error) {
      failures.push(error);
    }
  throw new AggregateError(
    failures,
    'No browser found. Install Chrome or run: npx playwright-core install chromium',
  );
}

async function json(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

export function publishedVersions(appUrl) {
  return json(new URL('versions-v8.json', appUrl));
}

/** The dataset of one release, or else the one a new visitor gets. */
export async function publishedDataset(appUrl, gtnhVersion) {
  const { versions, rollout } = await publishedVersions(appUrl);
  const version = gtnhVersion
    ? versions.find((entry) => entry.gtnhVersion === gtnhVersion)
    : (versions.find((entry) => entry.datasetId === rollout?.targetDatasetId) ?? versions[0]);
  if (!version) throw new Error(`${gtnhVersion} is not published`);
  const manifest = await json(
    new URL(version.packManifestUrl, new URL('versions-v8.json', appUrl)),
  );
  return { version, manifest };
}

/**
 * Tells what a request reads of a dataset: `start`, `order`, `ids`, `details`,
 * `ingredient-groups`, `recipes`, `special`, `chains` or `icons`.
 */
export function datasetReads({ files, parts, sheets }) {
  const family = new Map();
  for (const part of parts)
    for (let used = part; used && part.key; used = parts[used.prefix])
      if (!family.has(used) || used === part)
        family.set(used, /^(ids|details|ingredient-groups|recipes|special|\w+)/.exec(part.key)[0]);
  const icons = new Set(sheets.map(({ sha256 }) => `${sha256}.webp`));
  return (request) => {
    const name = new URL(request.url()).pathname.split('/').at(-1);
    if (icons.has(name)) return 'icons';
    const start = Number(/^bytes=(\d+)-/.exec(request.headers().range ?? '')?.[1]);
    return family.get(
      parts.find(({ file, offset }) => files[file].name === name && offset === start),
    );
  };
}

/** The address the runner's build reports analytics from. */
export const SITE_URL = 'https://dacurse.github.io/gtnh-recipe-browser/';

/**
 * Open the app at SITE_URL without leaving this computer: its files come from `appUrl`,
 * and nothing reaches the analytics project or the feedback worker.
 */
export async function serveSite(context, appUrl, edit = (body) => body) {
  const close = context.close.bind(context);
  context.close = async (options) => {
    await stopRoutes(context);
    await close(options);
  };
  await context.route(/posthog\.com|workers\.dev|feedback\.example/, (route) => route.abort());
  await context.route(`${SITE_URL}**`, async (route) => {
    const { pathname, href } = new URL(route.request().url());
    const response = await route.fetch({
      url: new URL(href.slice(SITE_URL.length), appUrl).href,
      maxRetries: 3,
    });
    if (/\/assets\/[^/]+\.js$/.test(pathname))
      await route.fulfill({ response, body: edit(await response.text()) });
    else await route.fulfill({ response });
  });
}

/** Open the app like `serveSite`, and collect the usage events it sends. */
export async function collectEvents(context, appUrl) {
  // PostHog ignores automated browsers, except in this local copy of the app.
  await serveSite(context, appUrl, (body) =>
    body.replace('respect_dnt:!0', 'opt_out_useragent_filter:!0,respect_dnt:!0'),
  );
  const events = [];
  const paths = [];
  await context.route('https://us.i.posthog.com/**', async (route) => {
    const request = route.request();
    paths.push(new URL(request.url()).pathname);
    const bytes = request.postDataBuffer();
    if (bytes) {
      const body = bytes[0] === 31 && bytes[1] === 139 ? gunzipSync(bytes) : bytes;
      const payload = JSON.parse(body.toString());
      assert.match(payload.api_key, /^phc_/);
      events.push(...payload.batch);
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":1}' });
  });
  const waitEvent = async (name, predicate = () => true, occurrence = 1) => {
    const deadline = Date.now() + 120000;
    const matching = () =>
      events.filter((event) => event.event === name && predicate(event.properties));
    while (matching().length < occurrence) {
      if (Date.now() > deadline)
        throw new Error(
          `Missing event: ${name}; received ${events.map((event) => event.event).join(', ')}`,
        );
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    console.log(`Verified analytics: ${name}`);
    return matching()[occurrence - 1];
  };
  return { events, paths, waitEvent };
}
