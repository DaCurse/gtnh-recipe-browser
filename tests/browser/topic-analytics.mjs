import assert from 'node:assert/strict';
import { collectEvents, launchBrowser, publishedDataset, serveSite, SITE_URL } from './harness.mjs';
// From a search engine over the glossary and a topic into the app: every page view counts once and
// keeps its source. A site with topic pages (`--url`) is checked with its own ones.

const [appUrl] = process.argv.slice(2);
const {
  version: { datasetId },
} = await publishedDataset(appUrl);
const GLOSSARY = `${SITE_URL}glossary/materials/`;
const TOPIC = `${SITE_URL}materials/steel/`;
const STEEL = `./?version=${datasetId}&amp;item=i:gregtech:gt.metaitem.01:11305&amp;view=recipes`;

const index = await (await fetch(appUrl)).text();
const pages = {
  [GLOSSARY]: `<!doctype html><html lang="en"><head><base href="../../" /><title>Materials</title>
    <script type="module" crossorigin src="./assets/${process.env.GLOSSARY_SCRIPT}"></script></head>
    <body><main><a href="materials/steel/">Steel</a>
    <form action="./" role="search"><input type="hidden" name="page" value="items" />
    <input name="search" aria-label="Search all items" /><button>Search</button></form></main></body></html>`,
  [TOPIC]: index.replace(
    '<head>',
    `<head><base href="../../" /><meta name="app-address" content="${STEEL}" />`,
  ),
};
const isBuilt = (await fetch(new URL('glossary/materials/', appUrl))).ok;

const browser = await launchBrowser();
const visit = async (options, open) => {
  const context = await browser.newContext({ serviceWorkers: 'block', ...options });
  const errors = [];
  try {
    const site = await open(context);
    if (!isBuilt)
      for (const [address, body] of Object.entries(pages))
        await context.route(`${address}*`, (route) =>
          route.fulfill({ contentType: 'text/html; charset=utf-8', body }),
        );
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    return { ...site, context, page, errors };
  } catch (error) {
    await context.close();
    throw error;
  }
};
/** What a page sends while it closes is still intercepted. */
const leave = async ({ context, page }) => {
  await page.goto('about:blank');
  await context.unrouteAll({ behavior: 'ignoreErrors' });
  await context.close();
};
const steel = (page) => page.locator('main').getByRole('link', { name: 'Steel', exact: true });
const view = ({ properties }) =>
  Object.fromEntries(
    ['screen', 'topic_group', 'from_page', 'from_group']
      .filter((name) => name in properties)
      .map((name) => [name, properties[name]]),
  );

try {
  const reported = await visit({}, (context) => collectEvents(context, appUrl));
  const { page, events, waitEvent } = reported;
  const views = () => events.filter(({ event }) => event === '$pageview');
  await page.goto(`${GLOSSARY}?utm_source=forum`, { referer: 'https://www.google.com/' });
  await waitEvent('$pageview');
  await page.reload();
  await waitEvent('$pageview', () => true, 2);
  await steel(page).click();
  await waitEvent('$pageview', () => true, 3);
  await page.locator('.topic-progress').waitFor({ state: 'detached', timeout: 60000 });
  await page.locator('.view-tabs [data-view=usages]').last().click();
  await waitEvent('$pageview', () => true, 4);
  await page.goto(GLOSSARY);
  await waitEvent('$pageview', () => true, 5);
  await page.getByLabel('Search all items').fill('iron');
  await page.keyboard.press('Enter');
  await waitEvent('$pageview', () => true, 6);
  await page.locator('.item-tile').first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(3500);
  const glossary = { screen: 'glossary', topic_group: 'materials' };
  const fromGlossary = { from_page: 'glossary', from_group: 'materials' };
  assert.deepEqual(views().map(view), [
    glossary,
    glossary,
    { screen: 'item', topic_group: 'materials', ...fromGlossary },
    { screen: 'item', from_page: 'topic', from_group: 'materials' },
    glossary,
    { screen: 'catalog', ...fromGlossary },
  ]);
  for (const { properties } of views()) {
    assert.equal(properties.$referring_domain, 'www.google.com', 'The source outlasts the page');
    assert.equal(properties.$session_entry_referring_domain, 'www.google.com');
    assert.equal(properties.utm_source, 'forum');
    for (const key of ['$current_url', '$pathname', '$referrer', '$session_entry_url'])
      assert.doesNotMatch(properties[key] ?? '', /materials|steel|iron|utm/, key);
  }
  assert.equal(new Set(views().map(({ properties }) => properties.$session_id)).size, 1);
  assert.equal(new Set(views().map(({ properties }) => properties.document_id)).size, 5);
  assert.deepEqual(reported.errors, []);
  await leave(reported);
  console.log('ok     each page view counts once, with its group, source and way into the app');

  const silent = async (name, options, prepare) => {
    let requests = 0;
    const visitor = await visit(options, async (context) => {
      await serveSite(context, appUrl);
      await context.route(/posthog\.com|feedback\.example/, (route) => {
        requests++;
        return route.abort();
      });
      await prepare?.(context);
    });
    await visitor.page.goto(GLOSSARY);
    await visitor.page.waitForTimeout(2500);
    assert.equal(await visitor.page.getByLabel('Search all items').isVisible(), true);
    await steel(visitor.page).click();
    assert.equal(visitor.page.url(), TOPIC);
    assert.equal(requests, 0, name);
    assert.deepEqual(visitor.errors, []);
    await leave(visitor);
    console.log(`ok     the glossary works ${name}, and sends nothing`);
  };
  await silent('without JavaScript', { javaScriptEnabled: false });
  await silent('with Do Not Track', {}, (context) =>
    context.addInitScript(() => Object.defineProperty(navigator, 'doNotTrack', { get: () => '1' })),
  );
  await silent('without its script', {}, (context) =>
    context.route(/\/assets\/[^/]+\.js$/, (route) => route.abort()),
  );
} finally {
  await browser.close();
}
