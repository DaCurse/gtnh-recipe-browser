import assert from 'node:assert/strict';
import { launchBrowser, publishedDataset } from './harness.mjs';
/* global document */
// A page that comes filled in, and what a visitor does while the app starts behind it.
const [base] = process.argv.slice(2);
const topicUrl = new URL('materials/steel/', base).href;
const browser = await launchBrowser();

/** A copy of what the app shows, like those that `tools/topic-pages/` makes. */
async function prefilledPage(context, version) {
  const page = await context.newPage();
  const params = new URLSearchParams({
    version: version.datasetId,
    item: 'i:gregtech:gt.metaitem.01:11305',
    view: 'recipes',
  });
  await page.goto(new URL(`?${params}`, base).href);
  await page.locator('.recipe-list article').nth(3).waitFor({ timeout: 45000 });
  await page.waitForFunction(() => !document.querySelector('.type-row[aria-busy="true"]'));
  const shell = await page.evaluate(() => {
    const app = document.querySelector('.app-shell').cloneNode(true);
    for (const card of [...app.querySelectorAll('.recipe-list > article')].slice(4)) card.remove();
    app.querySelector('.item-grid').replaceChildren();
    const add = (name, html, place) => {
      const element = document.createElement('div');
      element.className = 'topic-part';
      element.dataset.topic = name;
      element.innerHTML = html;
      place(element);
    };
    const paragraphs = '<p>Text of the topic.</p>'.repeat(60);
    add('intro', '<h1>Steel</h1><p>A material.</p>', (element) =>
      app.querySelector('.view-tabs').before(element),
    );
    add(
      'details',
      `<details open><summary><h2>First</h2></summary>${paragraphs}</details>` +
        `<details><summary><h2>Second</h2></summary><p id="inside">More.</p></details>` +
        `<p><a href="./?item=i:minecraft:apple:0&view=usages">Apple</a></p>${paragraphs}`,
      (element) => app.querySelector('.detail').append(element),
    );
    const usages = app.querySelector('.view-tabs [data-view=usages]');
    const details = usages.cloneNode();
    details.dataset.view = 'details';
    details.textContent = 'Details';
    usages.after(details);
    const progress = Object.assign(document.createElement('div'), { className: 'topic-progress' });
    app.querySelector('main').before(progress);
    return app.outerHTML;
  });
  await page.close();
  const index = await (await fetch(base)).text();
  return index
    .replace('<head>', '<head><base href="../../" />')
    .replace(
      '</head>',
      `<meta name="app-address" content="./?${params.toString().replaceAll('&', '&amp;')}" /></head>`,
    )
    .replace(/<title>.*<\/title>/, '<title>Steel in GTNH</title>')
    .replace(/<!--startup-shell-->[\s\S]*<!--\/startup-shell-->/, shell);
}

async function visit(html, options, act) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
    ...options,
  });
  try {
    await context.route(topicUrl, (route) =>
      route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }),
    );
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const live = () =>
      page.waitForFunction(() => !document.querySelector('.topic-progress'), null, {
        timeout: 45000,
      });
    await act(page, live);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
const open = async (page) => {
  await page.goto(topicUrl, { waitUntil: 'commit' });
  await page.locator('.app-behind').waitFor({ state: 'attached' });
};
const places = () =>
  ['.item-head', '[data-topic=intro]', '.view-tabs', '.type-row', '.recipe-list'].map((name) => {
    const { x, y, width } = document.querySelector(`#app ${name}`).getBoundingClientRect();
    return [name, x, y, width];
  });

try {
  const { version } = await publishedDataset(base);
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  });
  const html = await prefilledPage(context, version);
  await context.close();

  await visit(html, {}, async (page, live) => {
    await open(page);
    const before = await page.evaluate(places);
    await live();
    assert.deepEqual(await page.evaluate(places), before, 'Nothing moves when the app takes over');
    assert.equal(page.url(), topicUrl);
    assert.equal(await page.title(), 'Steel in GTNH');
    assert.equal(await page.locator('h1').count(), 1);
    await page.locator('[data-view=details]').click();
    await page.locator('.topic-part a', { hasText: 'Apple' }).click();
    await page.locator('.tooltip-header', { hasText: 'Apple' }).first().waitFor();
    assert.equal(new URL(page.url()).pathname, new URL(base).pathname);
    assert.equal(await page.locator('.topic-part').count(), 0);
    await page.goBack();
    await page.locator('.topic-part h1').waitFor();
    assert.equal(page.url(), topicUrl);
    console.log('ok     the app takes over in place, and Back returns to the page');
  });

  await visit(html, {}, async (page, live) => {
    await open(page);
    await page.locator('#app [data-view=usages]').click();
    await page.locator('.topic-progress [role=progressbar]').waitFor({ state: 'attached' });
    await live();
    await page.locator('.view-tabs .active[data-view=usages]').waitFor();
    console.log('ok     a button works that was used too early');
  });

  await visit(html, {}, async (page, live) => {
    await open(page);
    await page.locator('#app [data-view=usages]').click();
    await page.locator('#app [data-view=details]').click();
    await live();
    assert.equal(await page.locator('.view-tabs .active').innerText(), 'Details');
    console.log('ok     the last button wins of those that were used too early');
  });

  await visit(html, {}, async (page, live) => {
    await open(page);
    await page.locator('#app input[aria-label="Search catalog"]').first().click();
    await page.keyboard.type('motor');
    await live();
    const search = page.locator('input[aria-label="Search catalog"]');
    assert.equal(await search.inputValue(), 'motor');
    assert.ok(await search.evaluate((input) => input === document.activeElement));
    console.log('ok     a search goes on that began too early');
  });

  const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
  await visit(html, phone, async (page, live) => {
    await open(page);
    await page.locator('#app [data-view=details]').click();
    await page.locator('#app summary').nth(1).click();
    const top = () =>
      page.evaluate(() =>
        Math.round(document.querySelector('#app #inside').getBoundingClientRect().top),
      );
    const before = await top();
    await live();
    assert.equal(await top(), before, 'What the visitor reads stays in place');
    console.log('ok     a reader keeps the place and the opened section');
    const recipes = page.locator('.recipe-list article').first();
    assert.equal(await recipes.isVisible(), false);
    assert.equal(await page.locator('.view-tabs .active').innerText(), 'Details');
    await page.locator('[data-view=recipes]').click();
    await recipes.waitFor();
    assert.equal(await page.locator('.topic-part #inside').isVisible(), false);
    assert.equal(await page.locator('.topic-part #inside').count(), 1);
    console.log('ok     the text stays in the page while the recipes are shown');
  });

  await visit(html, {}, async (page) => {
    await page.route('**/store/**', (route) => route.abort());
    await open(page);
    await page.locator('.app-behind [role=alert]').waitFor({ state: 'attached', timeout: 45000 });
    assert.equal(await page.locator('#app h1').innerText(), 'Steel');
    await page.locator('#app [data-view=usages]').click();
    await page.locator('#app [role=alert]').waitFor();
    console.log('ok     the page stays without the app, which says why when it is needed');
  });
} finally {
  await browser.close();
}
