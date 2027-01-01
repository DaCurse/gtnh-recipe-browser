import assert from 'node:assert/strict';
import { launchBrowser, publishedDataset } from './harness.mjs';
/* global document */
// A page that comes filled in, and what a visitor does while the app starts behind it.
const [base] = process.argv.slice(2);
const topicUrl = new URL('materials/steel/', base).href;
const browser = await launchBrowser();

/** A copy of what the app shows, like those that `tools/topic-pages/` makes. */
async function prefilledPage(context, version, recipe) {
  const page = await context.newPage();
  const params = new URLSearchParams({
    version: version.datasetId,
    item: 'i:gregtech:gt.metaitem.01:11305',
    view: 'recipes',
  });
  await page.goto(new URL(`?${params}`, base).href);
  await page.locator('.recipe-list article').nth(3).waitFor({ timeout: 45000 });
  await page.waitForFunction(() => !document.querySelector('.type-row[aria-busy="true"]'));
  const shell = await page.evaluate((reference) => {
    const app = document.querySelector('.app-shell').cloneNode(true);
    for (const card of [...app.querySelectorAll('.recipe-list > article')].slice(4)) card.remove();
    app.querySelector('.item-grid').replaceChildren();
    const paragraphs = '<p>Text of the topic.</p>'.repeat(60);
    const recipe = `${reference.shardId} ${reference.record}`;
    const text = document.createElement('div');
    text.className = 'topic-text';
    text.innerHTML =
      `<h1>Steel</h1><p>A material.</p><details open><summary><h2>First</h2></summary>${paragraphs}</details>` +
      `<details><summary><h2>Second</h2></summary><p id="inside">More.</p></details>` +
      `<p><a href="./?item=i:minecraft:apple:0&view=usages">Apple</a></p><div data-recipe='${recipe}' style="width: 360px"><button>Before</button></div>` +
      `<details class="more"><summary>1 more recipe</summary><figure class="recipe"><div data-recipe='${recipe}'></div>` +
      `<figcaption><a href="./">In words</a></figcaption></figure></details>${paragraphs}`;
    const tabs = app.querySelector('.view-tabs');
    tabs.after(text);
    app.querySelector('.detail').classList.add('topic-open');
    const usages = tabs.querySelector('[data-view=usages]');
    const details = usages.cloneNode();
    details.dataset.view = 'details';
    details.textContent = 'Info';
    usages.after(details);
    for (const tab of tabs.querySelectorAll('[data-view]')) {
      tab.classList.toggle('active', tab === details);
      if (tab !== details)
        tab.append(Object.assign(document.createElement('span'), { className: 'feature-blip' }));
    }
    const progress = Object.assign(document.createElement('div'), { className: 'topic-progress' });
    app.querySelector('main').before(progress);
    return app.outerHTML;
  }, recipe);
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
  ['.item-head', '.view-tabs', '.topic-text h1', '.topic-text h2'].map((name) => {
    const { x, y, width } = document.querySelector(`#app ${name}`).getBoundingClientRect();
    return [name, x, y, width];
  });

try {
  const { version, manifest } = await publishedDataset(base);
  // Its layout in the game is wider than a panel.
  const { id: shardId } = manifest.manifest.recipeShards.find(({ id }) =>
    id.includes('Bricked_2520Blast'),
  );
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  });
  const html = await prefilledPage(context, version, { shardId, record: 0 });
  await context.close();

  await visit(html, {}, async (page, live) => {
    await open(page);
    const before = await page.evaluate(places);
    await live();
    assert.deepEqual(await page.evaluate(places), before, 'Nothing moves when the app takes over');
    assert.equal(page.url(), topicUrl);
    assert.equal(await page.title(), 'Steel in GTNH');
    assert.equal(await page.locator('h1').count(), 1);
    await page.locator('.topic-text a', { hasText: 'Apple' }).click();
    await page.locator('.tooltip-header', { hasText: 'Apple' }).first().waitFor();
    assert.equal(new URL(page.url()).pathname, new URL(base).pathname);
    assert.equal(await page.locator('.topic-text').count(), 0);
    await page.goBack();
    await page.locator('.topic-text h1').waitFor();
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
    await page.locator('#app [data-view=recipes]').click();
    await page.locator('#app [data-view=details]').click();
    await live();
    assert.equal(await page.locator('.view-tabs .active').innerText(), 'Info');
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
    await page.locator('#app summary').nth(1).click();
    const top = () =>
      page.evaluate(() =>
        Math.round(document.querySelector('#app #inside').getBoundingClientRect().top),
      );
    const before = await top();
    await live();
    assert.equal(await top(), before, 'What the visitor reads stays in place');
    console.log('ok     a reader keeps the place and the opened section');
  });

  await visit(html, {}, async (page, live) => {
    const active = () => page.locator('.view-tabs .active').innerText();
    const dots = () => page.locator('.view-tabs .feature-blip').count();
    const recipes = page.locator('.recipe-list article').first();
    await open(page);
    assert.equal(await dots(), 2);
    await page.locator('#app [data-view=recipes]').click();
    assert.equal(await recipes.isVisible(), true);
    await live();
    assert.match(await active(), /^Recipes/);
    assert.equal(await dots(), 1);
    assert.equal(await recipes.isVisible(), true);
    assert.equal(await page.locator('.topic-text #inside').count(), 1);
    assert.equal(page.url(), topicUrl);
    await page.locator('[data-view=usages]').click();
    await page.locator('.view-tabs .active[data-view=usages]').waitFor();
    assert.notEqual(page.url(), topicUrl);
    assert.equal(await dots(), 0);
    await page.locator('[data-view=details]').click();
    assert.equal(await active(), 'Info');
    assert.equal(await recipes.isVisible(), false);
    assert.equal(page.url(), topicUrl);
    await page.reload({ waitUntil: 'commit' });
    await live();
    assert.equal(await active(), 'Info');
    assert.equal(await dots(), 0);
    console.log('ok     tabs work before and after the switch, and lose their dots for good');
  });

  await visit(html, {}, async (page, live) => {
    const tabs = async () => (await page.locator('.view-tabs [data-view]').allInnerTexts()).length;
    await open(page);
    await live();
    await page.locator('[data-view=usages]').click();
    assert.equal(await tabs(), 3);
    await page.locator('input[aria-label="Search catalog"]').first().fill('steel ingot');
    const ingot = page.locator('.item-grid button[aria-label^="Steel Ingot"]').first();
    await ingot.click();
    await page.waitForFunction(() => !document.querySelector('[data-view=details]'));
    assert.equal(await tabs(), 2);
    assert.equal(await page.locator('.topic-text').count(), 0);
    assert.equal(new URL(page.url()).pathname, new URL(base).pathname);
    await page.goBack();
    await page.locator('[data-view=details]').click();
    await page.locator('.topic-text h1').waitFor();
    console.log('ok     an item that is opened in the app has no Info tab, also that of the page');
  });

  await visit(html, {}, async (page, live) => {
    await open(page);
    await live();
    const panel = page.locator('.topic-text > [data-recipe]');
    assert.equal(await panel.locator('article').count(), 0, 'Recipes out of sight are not loaded');
    await panel.scrollIntoViewIfNeeded();
    const more = page.locator('.topic-text .more');
    assert.equal(await more.locator('article').count(), 0);
    await more.locator('summary').click();
    await more.locator('article').waitFor();
    assert.equal(await more.locator('figcaption').innerText(), 'In words');
    assert.equal(await more.locator('figcaption a').count(), 0, 'No hidden links');
    const layout = await panel.locator('.machine-canvas').evaluate((canvas) => {
      const box = (element) => element.getBoundingClientRect();
      const [group, slots] = ['.group', '.slot-grid'].map((name) => canvas.querySelector(name));
      return {
        room: box(canvas.parentElement).width - box(canvas).width,
        shift: box(slots).left - box(group).left,
      };
    });
    assert(layout.room >= 0, 'A machine fits into its panel');
    assert(Math.abs(layout.shift) < 1, 'Its slots are where the game has them');
    const item = panel.locator('article .ingredient').last();
    await item.click();
    await page.waitForFunction(() => !document.querySelector('.topic-text'));
    console.log('ok     recipes in the text work like those of the app');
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
