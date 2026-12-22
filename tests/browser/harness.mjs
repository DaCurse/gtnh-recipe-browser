import { chromium } from 'playwright-core';

/** Playwright's own Chromium when it is installed, otherwise Chrome or Edge. */
export async function launchBrowser(options = {}) {
  const failures = [];
  for (const channel of [undefined, 'chrome', 'msedge'])
    try {
      return await chromium.launch({ headless: true, channel, ...options });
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
  return json(new URL('versions-v7.json', appUrl));
}

/** The dataset of one release, or else the one a new visitor gets. */
export async function publishedDataset(appUrl, gtnhVersion) {
  const { versions, rollout } = await publishedVersions(appUrl);
  const version = gtnhVersion
    ? versions.find((entry) => entry.gtnhVersion === gtnhVersion)
    : (versions.find((entry) => entry.datasetId === rollout?.targetDatasetId) ?? versions[0]);
  if (!version) throw new Error(`${gtnhVersion} is not published`);
  const manifest = await json(
    new URL(version.packManifestUrl, new URL('versions-v7.json', appUrl)),
  );
  return { version, manifest };
}

/** The address the runner's build reports analytics from. */
export const SITE_URL = 'https://dacurse.github.io/gtnh-recipe-browser/';

/**
 * Open the app at SITE_URL without leaving this computer: its files come from `appUrl`,
 * and nothing reaches the analytics project or the feedback worker.
 */
export async function serveSite(context, appUrl, edit = (body) => body) {
  await context.route(/posthog\.com|workers\.dev|feedback\.example/, (route) => route.abort());
  await context.route(`${SITE_URL}**`, async (route) => {
    const { pathname, href } = new URL(route.request().url());
    const response = await route.fetch({
      url: new URL(href.slice(SITE_URL.length), appUrl).href,
      maxRetries: 3,
    });
    if (/\/assets\/index-[^/]+\.js$/.test(pathname))
      await route.fulfill({ response, body: edit(await response.text()) });
    else await route.fulfill({ response });
  });
}
