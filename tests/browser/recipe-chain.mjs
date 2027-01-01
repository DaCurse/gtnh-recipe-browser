import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { datasetReads, launchBrowser, publishedDataset } from './harness.mjs';
/* global document, location, history, dispatchEvent, PopStateEvent, innerWidth */
const [appUrl, screenshotDirectory] = process.argv.slice(2);
const readBy = datasetReads((await publishedDataset(appUrl)).manifest);
const browser = await launchBrowser();
const molten = 'f:gregtech:molten.iron',
  dust = 'i:gregtech:gt.metaitem.01:2032';
try {
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  const errors = [];
  const graphReads = [];
  // A version can store the graph as a beginning that others share, and the rest.
  const readOnce = () => {
    assert.ok(graphReads.length > 0, 'The chain needs the graph');
    assert.deepEqual(graphReads, [...new Set(graphReads)], 'The graph is read once');
  };
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (readBy(request) === 'chains')
      graphReads.push(`${request.url()} ${request.headers().range}`);
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const start = new URL(appUrl);
  start.searchParams.set('page', 'items');
  await page.goto(start.href, { waitUntil: 'domcontentloaded' });
  await page.locator('.item-tile').first().waitFor({ timeout: 120000 });
  assert.equal(graphReads.length, 0, 'Normal browsing must not load the global graph');
  await page.getByRole('link', { name: 'Recipe Finder', exact: true }).click();
  await page.getByRole('button', { name: 'Recipe chain', exact: true }).click();
  assert.equal(new URL(page.url()).searchParams.get('finder-mode'), 'chain');
  // An empty chain explains itself on request and has something to try.
  const info = page.getByRole('button', { name: 'How this works' });
  await info.hover();
  assert.match(
    await page.getByRole('tooltip').innerText(),
    /Amounts and machine tiers are ignored/,
  );
  await page.mouse.move(0, 0);
  assert.equal(await page.getByRole('tooltip').count(), 0);
  const examples = page.locator('.empty-state button');
  assert.equal(await examples.count(), 3);
  assert.equal(graphReads.length, 0, 'An empty chain must not load the graph');
  await examples.first().click();
  await page.locator('.chain-steps').waitFor({ timeout: 120000 });
  const asked = new URL(page.url()).searchParams;
  assert.equal(asked.getAll('input').length, 1);
  assert.equal(asked.getAll('output').length, 1);
  const ask = (input, output) =>
    page.evaluate(
      ({ input, output }) => {
        const url = new URL(location.href);
        url.searchParams.set('input', input);
        url.searchParams.set('output', output);
        history.pushState({}, '', url);
        dispatchEvent(new PopStateEvent('popstate'));
      },
      { input, output },
    );
  await ask('i:minecraft:dirt:0', 'i:gregtech:gt.metaitem.01:2019');
  // An intermediate leaves only the ways that use it, and stays in the address.
  const through = page.getByRole('region', { name: 'Intermediate', exact: true });
  await through.getByRole('button', { name: 'Add intermediate', exact: true }).click();
  const intermediates = page.locator('dialog.finder-picker');
  await intermediates
    .getByRole('textbox', { name: 'Search catalog', exact: true })
    .fill('Brick Dust');
  await intermediates
    .getByRole('button', { name: 'Brick Dust', exact: true })
    .first()
    .click({ timeout: 60000 });
  await page.waitForFunction(() => new URL(location.href).searchParams.has('through'));
  await page
    .locator('.chain-overview .made', { hasText: 'Brick Dust' })
    .first()
    .waitFor({ timeout: 120000 });
  assert.equal(await page.getByRole('checkbox', { name: 'Allow other ingredients' }).count(), 0);
  await through.getByRole('button', { name: /^Remove Brick Dust/ }).click();
  assert.equal(new URL(page.url()).searchParams.has('through'), false);
  await page.getByRole('button', { name: 'Clear all', exact: true }).click();
  assert.equal(await examples.count(), 3);
  await ask(molten, dust);
  const finish = () =>
    page.waitForFunction(
      () => !document.querySelector('.chain-status, .chain-expanding > *'),
      undefined,
      {
        timeout: 120000,
      },
    );
  // A list closes when the page scrolls, so scroll there before the click.
  const openDepths = async () => {
    const depths = page.getByRole('button', { name: /^Maximum chain depth/ });
    await depths.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(500);
    await depths.click();
  };
  await page.locator('.chain-status').waitFor({ timeout: 120000 });
  await finish();
  assert.equal(await page.locator('.chain-view [role="alert"]').count(), 0);
  assert.equal(await page.locator('.chain-steps > li').count(), 2);
  assert.match(
    await page
      .locator('.chain-steps .card-head strong')
      .allTextContents()
      .then((v) => v.join(' ')),
    /Fluid Solidifier.*Macerator/,
  );
  // One list for the whole route, after its steps.
  const needs = page.getByRole('region', { name: 'Also needs' });
  assert.match(await needs.innerText(), /Mold[^]*Not used up/);
  assert.equal(await page.locator('.chain-steps').getByText('Also needs').count(), 0);
  const machines = await page.locator('.chain-steps .card-head strong').allTextContents();
  readOnce();
  console.log(JSON.stringify({ phase: 'route-ready' }));
  const link = page.url();
  const methods = page.getByRole('group', { name: /^\d+ routes/ });
  // With no other material in between, a way goes by what its machine takes.
  const direct = methods.getByRole('button', { name: 'Iron Plate', exact: true });
  const detour = methods.getByRole('button', { name: /^(?!Iron Plate$)/ }).first();
  // The other methods are clearly worse, so they wait until more are asked for.
  assert.equal(await detour.count(), 0);
  await page.getByRole('button', { name: '+ Find more routes', exact: true }).click();
  await detour.waitFor({ timeout: 120000 });
  await finish();
  assert.equal(await direct.getAttribute('aria-pressed'), 'true');
  await detour.click();
  await page.waitForFunction(
    (button) => button.ariaPressed === 'true',
    await detour.elementHandle(),
  );
  // The same way in other machines is no route of its own.
  await page.waitForFunction(
    (before) =>
      [...document.querySelectorAll('.chain-steps .card-head strong')]
        .map((name) => name.textContent)
        .join() !== before,
    machines.join(),
  );
  await direct.click();
  await page.waitForFunction(
    (button) => button.ariaPressed === 'true',
    await direct.elementHandle(),
  );
  readOnce();
  await page.setViewportSize({ width: 1100, height: 900 });
  // Steps read downward, with the whole route staying beside them.
  const boxes = await page.locator('.chain-steps > li').evaluateAll((items) =>
    items.map((el) => {
      const box = el.getBoundingClientRect();
      return { x: box.x, y: box.y };
    }),
  );
  assert(boxes[1].y > boxes[0].y && Math.abs(boxes[1].x - boxes[0].x) < 1);
  const overview = page.locator('.chain-overview');
  assert.equal(await overview.getByRole('button').count(), 2);
  await overview.getByRole('button').last().click();
  await page.waitForTimeout(800);
  const overviewBox = await overview.boundingBox();
  assert(overviewBox.y >= 0 && overviewBox.y < 900, 'The overview stays on screen');
  assert.equal(await overview.getByRole('button').last().getAttribute('aria-current'), 'step');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (screenshotDirectory) {
    await mkdir(screenshotDirectory, { recursive: true });
    await page.screenshot({ path: `${screenshotDirectory}/chain-desktop.png` });
  }
  await page.getByRole('checkbox', { name: 'Allow other ingredients' }).uncheck();
  await finish();
  assert.equal(await page.locator('.chain-steps > li').count(), 0);
  assert.match(await page.locator('.chain-empty').innerText(), /No route found/);
  await page.getByRole('checkbox', { name: 'Allow other ingredients' }).check();
  await finish();
  assert.equal(await page.locator('.chain-steps > li').count(), 2);
  readOnce();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (screenshotDirectory)
    await page.screenshot({ path: `${screenshotDirectory}/chain-mobile.png` });
  const mobileBoxes = await page.locator('.chain-steps > li').evaluateAll((items) =>
    items.map((el) => {
      const box = el.getBoundingClientRect();
      return { x: box.x, y: box.y };
    }),
  );
  assert(mobileBoxes[1].y > mobileBoxes[0].y);
  // Cache refresh must restore the graph without another immutable download.
  await page.reload();
  await page.locator('.chain-view').waitFor({ timeout: 120000 });
  await finish();
  assert.equal(page.url(), link);
  assert.equal(await page.locator('.chain-steps > li').count(), 2);
  readOnce();
  console.log(JSON.stringify({ phase: 'cache-ready' }));
  // Add the real missing tool and require every ingredient kind.
  await page.getByRole('button', { name: '+ Add input', exact: true }).click();
  const picker = page.locator('dialog.finder-picker');
  await picker.getByRole('textbox', { name: 'Search catalog', exact: true }).fill('Mold (Ingot)');
  await picker
    .getByRole('button', { name: 'Mold (Ingot)', exact: true })
    .first()
    .waitFor({ timeout: 120000 });
  await picker.getByRole('button', { name: 'Mold (Ingot)', exact: true }).first().click();
  await picker.waitFor({ state: 'detached' });
  await finish();
  await page.getByRole('checkbox', { name: 'Allow other ingredients' }).uncheck();
  await finish();
  assert.equal(await page.locator('.chain-steps > li').count(), 2);
  assert.equal(await page.locator('.chain-extras').count(), 0);
  await openDepths();
  await page.getByRole('option', { name: '6 steps' }).click();
  await finish();
  assert.equal(await page.locator('.chain-steps > li').count(), 2);
  // The reported Pu241 -> borrowed tungsten recovery -> Pu239 route must never reappear.
  await page.getByRole('checkbox', { name: 'Allow other ingredients' }).check();
  await page.evaluate(() => {
    const url = new URL(location.href);
    url.searchParams.delete('input');
    url.searchParams.delete('output');
    url.searchParams.set('input', 'i:gregtech:gt.metaitem.01:2101');
    url.searchParams.set('output', 'i:gregtech:gt.metaitem.01:2100');
    history.pushState({}, '', url);
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await finish();
  assert.equal(await page.locator('.chain-steps > li').count(), 0);
  assert.match(await page.locator('.chain-empty').innerText(), /No route (yet|found)/);
  // Oil must follow a real refining procedure, not a recovered container filled with borrowed diesel.
  await openDepths();
  await page.getByRole('option', { name: '12 steps' }).click();
  await finish();
  await page.evaluate(() => {
    const url = new URL(location.href);
    url.searchParams.set('input', 'f:BuildCraft|Energy:oil');
    url.searchParams.set('output', 'f:gregtech:nitrofuel');
    history.pushState({}, '', url);
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await finish();
  assert((await page.locator('.chain-steps > li').count()) >= 3);
  assert.match(await page.locator('.chain-steps .card-head strong').first().innerText(), /Distill/);
  assert.doesNotMatch(
    await page
      .locator('.chain-extras')
      .allTextContents()
      .then((items) => items.join(' ')),
    /Diesel/,
  );
  // A step switches to the recipe of another machine that does the same, and back.
  const switched = page
    .locator('.chain-steps > li')
    .filter({ has: page.getByRole('group', { name: /^Machine for step/ }) })
    .first();
  const switchedTitle = switched.locator('.card-head strong');
  const [own, other] = await switched.getByRole('group').getByRole('button').all();
  const ownTitle = await switchedTitle.innerText();
  assert.equal(await own.getAttribute('aria-pressed'), 'true');
  await other.click();
  await switched.locator('[aria-pressed="false"]').first().waitFor();
  await page.waitForFunction(
    ([title, before]) => title.textContent !== before,
    [await switchedTitle.elementHandle(), ownTitle],
  );
  assert.equal(await own.getAttribute('aria-pressed'), 'false');
  assert.equal(await other.getAttribute('aria-pressed'), 'true');
  await own.click();
  assert.equal(await switchedTitle.innerText(), ownTitle);
  const oilChoices = page.getByRole('navigation', {
    name: 'Variations of the route to Cetane-Boosted Diesel',
    exact: true,
  });
  const methodCount = () => methods.getByRole('button').count();
  const variations = async () => Number((await oilChoices.innerText()).match(/of (\d+)/)?.[1]);
  const beforeMore = await methodCount();
  const beforeVariations = await variations();
  await oilChoices.getByRole('button', { name: 'Variation', exact: true }).hover();
  assert.match(await page.getByRole('tooltip').innerText(), /same route/);
  await page.mouse.move(0, 0);
  const beforeSteps = await page.locator('.chain-steps > li').count();
  await page.getByRole('button', { name: '+ Find more routes', exact: true }).click();
  await page.getByRole('button', { name: 'Stop looking', exact: true }).waitFor();
  assert.equal(
    await page.locator('.chain-steps > li').count(),
    beforeSteps,
    'More search must keep existing results visible',
  );
  await page.getByRole('button', { name: 'Stop looking', exact: true }).click();
  await finish();
  assert.equal(await methodCount(), beforeMore);
  await oilChoices.getByRole('button', { name: 'Next variation', exact: true }).click();
  await oilChoices
    .getByText(`Variation 2 of ${beforeVariations}`, { exact: true })
    .waitFor({ timeout: 120000 });
  await page.getByRole('button', { name: '+ Find more routes', exact: true }).click();
  await finish();
  const afterMore = await methodCount();
  assert(afterMore > beforeMore, 'Broader oil search must reveal additional methods');
  await oilChoices.getByText(`Variation 2 of ${await variations()}`, { exact: true }).waitFor();
  readOnce();
  if (screenshotDirectory)
    await page.screenshot({ path: `${screenshotDirectory}/expanded-oil-routes-mobile.png` });
  // Things that have nothing to do with each other still get routes, but the page says so.
  const farFetched = page.getByText('Only far-fetched routes found.');
  assert.equal(await farFetched.count(), 0);
  await page.evaluate(() => {
    const url = new URL(location.href);
    url.searchParams.set('input', 'i:minecraft:feather:0');
    url.searchParams.set('output', 'i:gregtech:gt.metaitem.01:2098');
    history.pushState({}, '', url);
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await farFetched.waitFor({ timeout: 120000 });
  assert((await page.locator('.chain-steps > li').count()) > 0);
  if (screenshotDirectory) {
    await farFetched.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${screenshotDirectory}/far-fetched-mobile.png` });
    await page.setViewportSize({ width: 1280, height: 900 });
    await farFetched.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${screenshotDirectory}/far-fetched-desktop.png` });
    await page.setViewportSize({ width: 390, height: 844 });
  }
  // With nothing to start from, the page works back to what the world gives.
  const open = (parameters) =>
    page.evaluate((parameters) => {
      const url = new URL(location.href);
      url.searchParams.delete('through');
      url.searchParams.delete('input');
      url.searchParams.delete('output');
      for (const [name, value] of parameters) url.searchParams.append(name, value);
      history.pushState({}, '', url);
      dispatchEvent(new PopStateEvent('popstate'));
    }, parameters);
  const sources = page.getByRole('region', { name: 'Made from', exact: true });
  await open([['output', 'i:gregtech:gt.metaitem.01:2043']]);
  const pollucite = sources.getByRole('button', { name: 'Raw Pollucite Ore' });
  await pollucite.waitFor({ timeout: 120000 });
  assert.equal(await pollucite.getAttribute('aria-pressed'), 'true');
  await page.locator('.chain-steps').waitFor({ timeout: 120000 });
  // The route begins with NEI's own page about the ore.
  const origin = page.locator('.chain-steps > li').first();
  await origin.getByRole('heading', { name: 'Find Raw Pollucite Ore' }).waitFor();
  await origin.getByText('Vein Stats').waitFor({ timeout: 120000 });
  await origin.getByLabel('Overworld', { exact: true }).waitFor();
  // Ores that meet in what a machine turns into rubidium share a button, and show below it.
  const cobalt = sources.getByRole('button', { name: 'Molten Cobalt' });
  assert.equal(await cobalt.getAttribute('title'), 'Fusion Reactor from Molten Cobalt');
  assert.equal(await sources.getByRole('button', { name: 'Raw Cobaltite Ore' }).count(), 0);
  await cobalt.click();
  const ores = sources.getByRole('group', { name: 'Molten Cobalt is made from' });
  await ores.getByRole('button', { name: 'Raw Pentlandite Ore', pressed: true }).waitFor();
  await ores.getByRole('button', { name: 'Raw Cobaltite Ore' }).click();
  await origin.getByRole('heading', { name: 'Find Raw Cobaltite Ore' }).waitFor();
  assert.equal(await cobalt.getAttribute('aria-pressed'), 'true');
  // Fusion takes less power than the furnace that gives europium from monazite, so it comes first.
  await open([['output', 'i:gregtech:gt.metaitem.01:2070']]);
  // The long line takes more steps than were allowed so far. Without it, the ore has one button.
  await sources.getByRole('button', { name: 'Raw Monazite Ore' }).waitFor({ timeout: 120000 });
  await page.getByRole('button', { name: /^Maximum chain depth/ }).click();
  await page.getByRole('option', { name: '24 steps' }).click();
  const monazite = sources.getByRole('button', { name: 'Monazite Froth' });
  await monazite.waitFor({ timeout: 120000 });
  const neodymium = sources.getByRole('button', { name: 'Molten Neodymium' });
  assert.equal(await neodymium.getAttribute('aria-pressed'), 'true');
  // The step that makes the europium stands out, as its ingot and dust are only shapes of it.
  const key = page.locator('.chain-steps > .key');
  await key.getByText('Fusion Reactor', { exact: true }).waitFor({ timeout: 120000 });
  assert.equal(await key.count(), 1);
  // Fusion is easier from monazite too, but this button is for the furnace.
  assert.match(await monazite.getAttribute('title'), /^Vacuum Furnace/);
  await monazite.click();
  await page
    .locator('.chain-steps > li')
    .last()
    .getByText('Vacuum Furnace', { exact: true })
    .first()
    .waitFor({ timeout: 120000 });
  // The same ore has a long line too. Each of the two buttons opens its own route.
  const oxide = sources.getByRole('button', { name: 'Europium Oxide Dust' });
  assert.equal(await oxide.getAttribute('aria-pressed'), 'false');
  await oxide.click();
  await key.getByText('Electrolyzer', { exact: true }).first().waitFor({ timeout: 120000 });
  assert.equal(await oxide.getAttribute('aria-pressed'), 'true');
  assert.equal(await monazite.getAttribute('aria-pressed'), 'false');
  await sources
    .getByRole('group', { name: 'Europium Oxide Dust is made from' })
    .getByRole('button', { name: 'Raw Monazite Ore', pressed: true })
    .waitFor();
  // Those buttons are the choice of routes, so there is no second one.
  assert.equal(
    await page
      .locator('.chain-route')
      .getByRole('group', { name: /routes/ })
      .count(),
    0,
  );
  // What bees and machines in orbit bring comes last. A machine has no steps, only its page.
  await open([['output', 'f:miscutils:xenon']]);
  const siphon = sources.getByRole('button', { name: 'Planetary Gas Siphon' });
  await siphon.waitFor({ timeout: 120000 });
  const offers = (await sources.getByRole('button').allInnerTexts()).map((text) => text.trim());
  assert(offers.indexOf('Xenon Comb') > 0);
  assert(offers.indexOf('Planetary Gas Siphon') > offers.indexOf('Xenon Comb'));
  assert(offers.indexOf('Space Pumping Module Mk-I') > offers.indexOf('Planetary Gas Siphon'));
  await siphon.click();
  await page.locator('.chain-route').getByText('Neptune').waitFor({ timeout: 120000 });
  assert.equal(await page.locator('.chain-steps').count(), 0);
  // A machine that takes nothing is the first step of its route.
  await open([['output', 'f:IC2:ic2uumatter']]);
  await sources.getByRole('button', { name: 'Mass Fabrication' }).waitFor({ timeout: 120000 });
  await page.locator('.chain-steps').getByText('Mass Fabrication').waitFor({ timeout: 120000 });
  assert.equal(await page.locator('.chain-steps > li').count(), 1);
  // Amplifier is made of scrap, which only the recycler gives.
  await sources.getByRole('button', { name: 'UU Amplifier' }).click();
  await page
    .locator('.chain-route')
    .getByText('Turns most items into Scrap')
    .waitFor({ timeout: 120000 });
  await sources.getByRole('button', { name: 'UUA Berry' }).waitFor({ timeout: 120000 });
  // What grows on trees needs no recipe, but is sold too.
  await open([['output', 'i:IC2:itemHarz:0']]);
  await sources.getByRole('button', { name: 'Vending Machine' }).click();
  await page.locator('.chain-route').getByText('Sticky Resin').first().waitFor({ timeout: 120000 });
  // The Wither comes before what takes a rocket, a crop or a bee.
  await open([['output', 'i:minecraft:nether_star:0']]);
  const mobs = sources.getByRole('button', { name: 'Mobs' });
  await mobs.waitFor({ timeout: 120000 });
  assert.equal(await mobs.getAttribute('aria-pressed'), 'true');
  await page.locator('.chain-route').getByText('Wither').first().waitFor({ timeout: 120000 });
  await sources.getByRole('button', { name: 'Star Wart' }).click();
  await page.locator('.chain-steps').getByText('Find Star Wart').waitFor({ timeout: 120000 });
  // The three boxes keep their buttons inside at every width.
  for (const width of [700, 760, 888, 1000, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    const room = await page
      .locator('.constraint-side')
      .evaluateAll((boxes) =>
        boxes.map(
          (box) =>
            box.getBoundingClientRect().right -
            box.querySelector('.side-heading button').getBoundingClientRect().right,
        ),
      );
    assert(Math.min(...room) >= 14, `${width}: ${room}`);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  // Another output replaces the sources, and another source the routes.
  await open([['output', 'i:gregtech:gt.metaitem.01:2059']]);
  const lead = sources.getByRole('button', { name: 'Raw Lead Ore' });
  await lead.waitFor({ timeout: 120000 });
  // Lead turns into tellurium in a furnace, while its own ore already has it.
  assert.match(await lead.getAttribute('title'), /^Blast Furnace/);
  assert.equal(
    await sources.getByRole('button', { name: 'Raw Tellurium Ore' }).getAttribute('title'),
    null,
  );
  await sources.getByRole('button', { name: 'Alburnite Dust' }).click();
  const more = sources.getByRole('button', { name: /^\d+ more$/ });
  await more.click();
  await sources.getByRole('button', { name: 'Raw Cerite Ore' }).waitFor();
  assert.equal(await more.count(), 0);
  await sources.getByRole('button', { name: 'Raw Tellurium Ore' }).click();
  await origin.getByRole('heading', { name: 'Find Raw Tellurium Ore' }).waitFor();
  await lead.click();
  await finish();
  const fromLead = await page.locator('.chain-steps').innerText();
  // The list of what a route takes from outside looks for routes to any of it.
  const needed = page.getByRole('region', { name: 'Also needs' });
  const lookUp = needed.getByRole('button', { name: /^Routes to / }).first();
  assert.equal(await needed.getByRole('button', { name: /^Routes to Programmed/ }).count(), 0);
  const wanted = (await lookUp.getAttribute('aria-label')).replace('Routes to ', '');
  const before = page.url();
  await lookUp.click();
  await page
    .getByRole('region', { name: 'Required outputs' })
    .getByRole('button', { name: `Remove ${wanted} from outputs`, exact: true })
    .waitFor();
  assert.equal(new URL(page.url()).searchParams.getAll('output').length, 1);
  assert.equal(new URL(page.url()).searchParams.has('input'), false);
  assert.equal(await page.getByRole('heading', { name: 'Outputs' }).isVisible(), true);
  await page.goBack();
  await page.waitForURL(before);
  await finish();
  await lead.click();
  await finish();
  // It also shows the same output through any of it, with the ways to that first.
  await open([['output', 'f:gregtech:prismaticgas']]);
  await finish();
  await needed.getByRole('button', { name: 'Through Boron Plasma' }).click({ timeout: 120000 });
  await page
    .getByRole('region', { name: 'Boron Plasma is made from', exact: true })
    .getByRole('button', { name: 'Molten Lithium' })
    .waitFor({ timeout: 120000 });
  assert.equal(new URL(page.url()).searchParams.get('output'), 'f:gregtech:prismaticgas');
  await through.getByRole('button', { name: /^Remove Boron Plasma/ }).waitFor();
  await finish();
  assert.match(await page.locator('.chain-overview').innerText(), /Boron Plasma[^]*Prismatic Gas/);
  // A long line that goes on from what it also needs isn't far-fetched, as both parts are usual.
  await open([
    ['output', 'f:gregtech:prismaticacid'],
    ['through', 'i:gregtech:gt.metaitem.01:2516'],
  ]);
  await page
    .getByRole('region', { name: 'Certus Quartz Dust is made from', exact: true })
    .waitFor({ timeout: 120000 });
  await finish();
  assert.equal(await page.getByText(/^Only far-fetched/).count(), 0);
  await open([['output', 'i:gregtech:gt.metaitem.01:2059']]);
  await lead.waitFor({ timeout: 120000 });
  const second = sources.getByRole('button', { name: 'Raw Miessiite Ore' });
  await second.click();
  await page.waitForFunction(
    (before) => {
      const steps = document.querySelector('.chain-steps');
      return steps && steps.innerText !== before;
    },
    fromLead,
    { timeout: 120000 },
  );
  assert.equal(await second.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  // Who gets to infinity is late enough for the plasma forge, which takes the same catalyst.
  await open([
    ['input', 'i:Avaritia:Resource:5'],
    ['output', 'i:Avaritia:Resource:6'],
  ]);
  await methods
    .getByRole('button', { name: 'Infinity Catalyst', exact: true })
    .waitFor({ timeout: 120000 });
  assert.equal(await methods.getByRole('button').count(), 2);
  // A casing is made of steel, and steel of iron. A gas or coal alone makes neither.
  await open([['output', 'i:gregtech:gt.blockcasings:1']]);
  await sources
    .getByRole('button', { name: 'Iron Ingot', exact: true })
    .waitFor({ timeout: 120000 });
  assert.equal(
    await sources.getByRole('button').first().getAttribute('title'),
    'Bricked Blast Furnace from Iron Ingot',
  );
  // Any circuit makes a programmed one, which turns back into this one. That makes no circuit.
  await open([['output', 'i:IC2:itemPartCircuit:0']]);
  await sources
    .getByRole('button', { name: 'Circuit Board', exact: true })
    .waitFor({ timeout: 120000 });
  // A meteor brings the ore of a far planet sooner than a rocket gets there. Both are on offer.
  await open([['output', 'i:gregtech:gt.metaitem.03:5394']]);
  const places = page.locator('.found-page');
  await places.getByText('Meteor Ritual').waitFor({ timeout: 120000 });
  await places.getByRole('button', { name: /^Next/ }).click();
  await places.getByText('Vein Stats').waitFor();
  // No recipe makes the air of the Nether, so the route begins with the hatch that takes it in.
  await open([['output', 'f:gregtech:nethersemifluid']]);
  await origin.getByRole('heading', { name: 'Find Nether Air' }).waitFor({ timeout: 120000 });
  assert.match(await origin.innerText(), /Air Intake Hatch\s+Collects Nether Air in the Nether/);
  await open([['output', 'i:gregtech:gt.metaitem.03:5089']]);
  await page.getByText('No need to make this').waitFor({ timeout: 120000 });
  await open([
    ['output', 'i:gregtech:gt.metaitem.01:2043'],
    ['output', 'i:gregtech:gt.metaitem.01:2059'],
  ]);
  await page.getByText('Add an input', { exact: true }).waitFor();
  await open([['output', 'i:gregtech:gt.metaitem.01:2043']]);
  await pollucite.waitFor({ timeout: 120000 });
  // Changing modes and clearing must suppress stale worker and detail responses.
  await page.getByRole('button', { name: 'Single recipe', exact: true }).click();
  assert.equal(await page.locator('.chain-view').count(), 0);
  await page.getByRole('button', { name: 'Recipe chain', exact: true }).click();
  await page.getByRole('button', { name: 'Clear all', exact: true }).click();
  await page.waitForTimeout(1000);
  assert.equal(await page.locator('.chain-view').count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      realItemFluidConversion: true,
      steps: 2,
      missingToolVisible: true,
      strictWithTool: true,
      strictWithoutToolRejected: true,
      workerGraphReuse: true,
      cachedGraphRefresh: true,
      shareableMode: true,
      mobileLayout: true,
      stepOverviewStaysVisible: true,
      selectableAlternatives: true,
      sourcesWithoutInput: true,
      borrowedTungstenRejected: true,
      realOilRefinery: true,
      initialOilMethods: beforeMore,
      expandedOilMethods: afterMore,
      cancellableExpansion: true,
      retainedSelectedRoute: true,
      borrowedDieselContainerDetourRejected: true,
      staleClear: true,
      normalBrowseGraphReads: 0,
      errors,
    }),
  );
  await context.close();
} finally {
  await browser.close();
}
