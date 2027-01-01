import assert from 'node:assert/strict';
import { collectEvents, launchBrowser, SITE_URL } from './harness.mjs';

/** Usage of the recipe finder and recipe chain. */
const [appUrl] = process.argv.slice(2);
const browser = await launchBrowser();
const TIMEOUT = { timeout: 120000 };

async function open({ script } = {}) {
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1280, height: 960 },
  });
  const collected = await collectEvents(context, appUrl);
  if (script) await context.addInitScript(script);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return { ...collected, context, page, errors };
}

/** Events name items as players do, and leave out where files are. */
function assertNoIds(events) {
  for (const { event, properties } of events)
    if (/^(chain_|finder_(machine|choice|search))/.test(event))
      assert.doesNotMatch(JSON.stringify(properties), /[if]:[a-z]+:|\/store\//, `${event} has IDs`);
}

try {
  const { context, page, errors, events, waitEvent } = await open();
  const steps = page.locator('.chain-steps > li').first();
  const count = (name) => events.filter(({ event }) => event === name).length;

  // An example without an input starts from a suggestion.
  await page.goto(`${SITE_URL}?page=finder&finder-mode=chain`);
  await page.locator('.empty-state button', { hasText: 'How to make' }).click(TIMEOUT);
  const example = (await waitEvent('chain_example_opened')).properties;
  assert.equal(example.input_name, '');
  await steps.waitFor(TIMEOUT);
  const suggested = (await waitEvent('chain_search_completed')).properties;
  assert.equal(suggested.output_names, example.output_name);
  assert.equal(suggested.input_count, 0);
  assert.equal(suggested.start_picked, false);
  assert.equal(suggested.way_number, 1);
  assert.ok(suggested.start_name && suggested.way_count > 1 && suggested.method_count > 0);
  assert.ok(suggested.load_ms > 0 && suggested.step_count > 0);

  // Another start searches again, and says that the person chose it.
  const sources = page.getByRole('region', { name: 'Made from', exact: true });
  await sources.getByRole('button', { pressed: false }).first().click();
  const picked = (await waitEvent('chain_source_selected')).properties;
  assert.equal(picked.list, 'ways');
  assert.equal(picked.way_number, 2);
  const again = await waitEvent('chain_search_completed', (p) => p.start_picked === true);
  assert.equal(again.properties.start_name, picked.start_name);
  assert.equal(again.properties.load_ms, undefined, 'The recipes load once');

  // An intermediate counts like an input or output.
  const chainOf = (input, output) =>
    `${SITE_URL}?page=finder&finder-mode=chain&input=${input}&output=${output}`;
  await page.goto(chainOf('i:gregtech:gt.metaitem.03:5822', 'i:gregtech:gt.metaitem.01:2375'));
  await steps.waitFor(TIMEOUT);
  const direct = (await waitEvent('chain_search_completed', (p) => p.input_count === 1)).properties;
  assert.equal(direct.start_name, undefined);
  assert.equal(direct.through_name, undefined);

  // Routes and their variations tell which one was opened.
  const variations = page.getByRole('navigation', { name: /^Variations/ });
  await variations.getByRole('button', { name: /next/i }).click();
  const variation = (await waitEvent('chain_route_viewed', (p) => p.picked === 'variation'))
    .properties;
  assert.equal(variation.variation_number, 2);
  assert.ok(variation.method_name && variation.variation_count > 1);
  const routes = page.getByRole('group', { name: /^\d+ routes/ });
  await routes.getByRole('button', { pressed: false, disabled: false }).first().click();
  const route = (await waitEvent('chain_route_viewed', (p) => p.picked === 'route')).properties;
  assert.notEqual(route.method_number, variation.method_number);
  assert.equal(route.variation_number, 1);

  const machines = page.getByRole('group', { name: /^Machine for step/ }).first();
  await machines.getByRole('button', { pressed: true }).click();
  assert.equal(count('chain_machine_switched'), 0, 'The machine in use is no switch');
  const other = machines.getByRole('button', { pressed: false }).first();
  const machine = (await other.innerText()).trim();
  await other.click();
  const switched = (await waitEvent('chain_machine_switched')).properties;
  assert.equal(switched.machine, machine);
  assert.notEqual(switched.previous_machine, machine);

  await page.getByRole('button', { name: 'Add intermediate', exact: true }).click();
  const picker = page.locator('dialog.finder-picker');
  await picker.getByRole('textbox', { name: 'Search catalog', exact: true }).fill('Bauxite Dust');
  await picker.getByRole('button', { name: 'Bauxite Dust', exact: true }).first().click(TIMEOUT);
  const isAdded = (side, by) => (p) => p.side === side && p.added_by === by && p.mode === 'chain';
  await waitEvent('finder_ingredient_added', isAdded('through', 'picker'));
  await waitEvent('chain_search_completed', (p) => p.through_name === 'Bauxite Dust');
  await steps.waitFor(TIMEOUT);
  const asked = [...new URL(page.url()).searchParams.values()];
  const slots = page.locator('.chain-steps .ingredient:not(:has(.ore-count))');
  const ids = await slots.evaluateAll((all) => all.map(({ dataset }) => dataset.item));
  const slot = slots.nth(ids.findIndex((id) => !asked.includes(id)));
  await slot.scrollIntoViewIfNeeded();
  const from = await slot.boundingBox();
  await page.mouse.move(from.x + 20, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 40, { steps: 3 });
  const inputs = await page.locator('[data-item-place="inputs"]').boundingBox();
  await page.mouse.move(inputs.x + 60, inputs.y + 20, { steps: 5 });
  await page.mouse.up();
  await waitEvent('finder_ingredient_added', isAdded('inputs', 'drag'));

  // Going on to something that the route also needs tells what it was and where it was needed.
  await page.goto(`${SITE_URL}?page=finder&finder-mode=chain&output=i:gregtech:gt.blockcasings:1`);
  const middle = page.locator('.chain-extras button', { hasText: /^Through$/ }).first();
  await middle.click(TIMEOUT);
  await waitEvent('chain_ingredient_followed', (p) => p.button === 'through');
  await waitEvent('chain_search_completed', (p) => p.through_name);
  await page.goBack();
  const needed = page.getByRole('button', { name: /^Routes to / }).first();
  const ingredient = (await needed.getAttribute('aria-label', TIMEOUT)).replace('Routes to ', '');
  await needed.click();
  const followed = (await waitEvent('chain_ingredient_followed', (p) => p.button === 'routes'))
    .properties;
  assert.equal(followed.ingredient_name, ingredient);
  assert.equal(followed.output_names, 'LV Machine Casing');
  await waitEvent('chain_search_completed', (p) => p.output_names === ingredient);

  // Nothing found counts too.
  await page.goto(`${SITE_URL}?page=finder&finder-mode=chain&output=i:minecraft:bedrock:0`);
  await page.locator('.chain-view .empty-state').waitFor(TIMEOUT);
  const none = await waitEvent('chain_search_completed', (p) => p.output_names === 'Bedrock');
  assert.equal(none.properties.route_count, 0);
  assert.equal(typeof none.properties.found_in_world, 'boolean');

  // The recipe finder: a machine, and one recipe of several.
  await page.goto(`${SITE_URL}?page=finder&output=i:gregtech:gt.metaitem.01:2032`);
  await waitEvent('recipe_search_completed');
  const choice = page.locator('.machine-recipes .strip button[aria-pressed="false"]').first();
  await choice.click(TIMEOUT);
  const chosen = (await waitEvent('finder_choice_picked')).properties;
  assert.ok(chosen.machine && chosen.number > 1 && chosen.wanted === true);
  assert.ok(['choices', 'swaps', 'batches'].includes(chosen.row));
  await page.locator('.finder-machines .machine-tab').nth(1).click();
  const only = (await waitEvent('finder_machine_selected')).properties;
  assert.ok(only.machine && only.machine_count > 1 && only.result_count > 0);

  assertNoIds(events);
  assert.deepEqual(errors, []);
  await context.unrouteAll({ behavior: 'ignoreErrors' });
  await context.close();

  // Failures say what the person was after. A new visitor has none of the recipes stored yet.
  const fresh = await open();
  await fresh.page.goto(`${SITE_URL}?page=finder&output=i:gregtech:gt.metaitem.01:2032`);
  await fresh.waitEvent('recipe_search_completed');
  await fresh.context.route('**/store/**', (route) => route.abort());
  await fresh.page.getByRole('button', { name: 'Recipe chain', exact: true }).click();
  const failed = (await fresh.waitEvent('finder_search_failed')).properties;
  assert.equal(failed.mode, 'chain');
  assert.equal(failed.stage, 'load');
  assert.equal(failed.failure, 'network');
  assert.equal(failed.output_names, 'Iron Dust');
  assertNoIds(fresh.events);
  await fresh.context.unrouteAll({ behavior: 'ignoreErrors' });
  await fresh.context.close();

  // The guide's own example doesn't count as something that a visitor looked for.
  const guided = await open({ script: () => localStorage.removeItem('gtnh-finder-2-discovered') });
  await guided.page.goto(SITE_URL);
  await guided.page.getByRole('link', { name: 'Recipe Finder', exact: true }).click(TIMEOUT);
  for (const step of [1, 2, 3, 4]) {
    await guided.waitEvent('guide_step_viewed', (p) => p.guide === 'finder' && p.step === step);
    await guided.page.locator('.bubble footer button').click();
  }
  const ended = await guided.waitEvent('guide_finished');
  assert.equal(ended.properties.completed, true);
  const search = await guided.waitEvent('chain_search_completed');
  assert.equal(search.properties.guide, 'finder');
  assert.ok(search.properties.way_count > 1, 'The example has routes to compare');
  await guided.context.unrouteAll({ behavior: 'ignoreErrors' });
  await guided.context.close();
  console.log('Usage of the recipe finder and recipe chain is reported');
} finally {
  await browser.close();
}
