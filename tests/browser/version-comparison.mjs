import assert from 'node:assert/strict';

const [appUrl, playwrightModule] = process.argv.slice(2);
if (!appUrl || !playwrightModule) {
  throw new Error('Usage: node tests/browser/version-comparison.mjs <app-url> <playwright-module>');
}

const [recipeIndex, questIndex] = await Promise.all(
  ['versions-v7.json', 'quests/versions.json'].map(async (path) =>
    (await fetch(new URL(path, appUrl))).json(),
  ),
);
const [current, target, alternate] = recipeIndex.versions;
const currentQuest = questIndex.versions.find((row) => row.version === current.gtnhVersion);
const targetQuest = questIndex.versions.find((row) => row.version === target.gtnhVersion);

const { chromium } = await import(playwrightModule);
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const requests = new Set();
  page.on('request', (request) => requests.add(request.url()));
  const loading = page.getByRole('progressbar', { name: 'Loading comparison' });
  const compare = page.getByRole('button', { name: 'Compare versions', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Compare versions' });
  const versionPicker = dialog.getByLabel('Compare with');
  const itemUrl = new URL(appUrl);
  itemUrl.search = new URLSearchParams({
    version: current.datasetId,
    item: 'i:minecraft:stone:0',
    view: 'recipes',
  });
  await page.goto(itemUrl.href, { waitUntil: 'domcontentloaded' });
  await compare.waitFor({ timeout: 60_000 });
  const targetManifest = new URL(target.packManifestUrl, appUrl).href;
  const manifest = await (await fetch(targetManifest)).json();
  const bootstrapPages = manifest.recordPages
    .filter((asset) => asset.family === 'bootstrap')
    .map((asset) => new URL(asset.url, targetManifest).href);
  const beforeComparison = new Set(requests);
  const alternateManifest = new URL(alternate.packManifestUrl, appUrl).href;
  assert.equal(requests.has(targetManifest), false);
  let releaseItem;
  const itemGate = new Promise((resolve) => (releaseItem = resolve));
  await page.route(targetManifest, async (route) => {
    await itemGate;
    await route.continue();
  });
  try {
    await compare.click();
    await loading.waitFor();
    assert.equal(await dialog.locator('.comparison-loading .tooltip-skeleton').count(), 1);
    assert.equal(
      await dialog.locator('.panels').count(),
      0,
      'Neither item is shown during loading',
    );
  } finally {
    releaseItem();
  }
  await dialog.locator('.minecraft-tooltip').nth(1).waitFor({ timeout: 60_000 });
  assert.equal(requests.has(targetManifest), true);
  const newBootstrapPages = bootstrapPages.filter(
    (url) => requests.has(url) && !beforeComparison.has(url),
  );
  assert.ok(
    newBootstrapPages.length < bootstrapPages.length / 2,
    'Comparison skips most bootstrap pages',
  );
  assert.equal(requests.has(alternateManifest), false);
  assert.equal(await versionPicker.inputValue(), target.datasetId);
  assert.equal(new URL(page.url()).searchParams.get('version'), current.datasetId);
  await versionPicker.selectOption(alternate.datasetId);
  await dialog.locator('.minecraft-tooltip').nth(1).waitFor({ timeout: 60_000 });
  assert.equal(requests.has(alternateManifest), true);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await compare.evaluate((button) => button.matches(':focus')), true);

  const groupUrl = new URL(itemUrl);
  groupUrl.searchParams.set('item', 'o:netherrack');
  await page.goto(groupUrl.href, { waitUntil: 'domcontentloaded' });
  await compare.waitFor({ timeout: 60_000 });
  await compare.click();
  await dialog.locator('.minecraft-tooltip').nth(1).waitFor({ timeout: 60_000 });
  assert.match(
    await dialog.getByRole('region', { name: 'Comparison version' }).innerText(),
    /interchangeable items?/,
  );
  await page.keyboard.press('Escape');

  await page.setViewportSize({ width: 390, height: 844 });
  const questUrl = new URL(appUrl);
  questUrl.search = new URLSearchParams({
    version: current.datasetId,
    page: 'quests',
    'quest-version': currentQuest.version,
    chapter: 'q0',
    quest: 'q0',
  });
  await page.goto(questUrl.href, { waitUntil: 'domcontentloaded' });
  await compare.waitFor({ timeout: 60_000 });
  const alternateQuestPack = new URL(targetQuest.url, new URL('quests/versions.json', appUrl)).href;
  assert.equal(requests.has(alternateQuestPack), false);
  let releaseQuest;
  const questGate = new Promise((resolve) => (releaseQuest = resolve));
  await page.route(alternateQuestPack, async (route) => {
    await questGate;
    await route.continue();
  });
  try {
    await compare.click();
    await loading.waitFor();
    assert.equal(
      await dialog.locator('.panels').count(),
      0,
      'Neither quest is shown during loading',
    );
  } finally {
    releaseQuest();
  }
  await dialog
    .getByRole('region', { name: 'Quest description' })
    .nth(1)
    .waitFor({ timeout: 60_000 });
  assert.equal(requests.has(alternateQuestPack), true);
  assert.equal(await versionPicker.inputValue(), targetQuest.version);
  assert.equal(new URL(page.url()).searchParams.get('quest-version'), currentQuest.version);
  console.log(
    `Item comparison requested ${newBootstrapPages.length} additional bootstrap pages out of ${bootstrapPages.length}. Loader, ingredient groups, quests, and focus restoration verified.`,
  );
} finally {
  await browser.close();
}
