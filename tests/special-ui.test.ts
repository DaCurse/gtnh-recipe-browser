import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  boundedSpecialPage,
  gtDimensionDisplayGoodsId,
  humanizeGtOreName,
  isSpecialViewEnabled,
  specialCategory,
  humanizeSpecialName,
  specialLookupMatchesView,
  specialSearchText,
  toSpecialGoods,
  toSpecialGoodsList,
  type SpecialRecord,
} from '../src/lib/special/specialData';

describe('NEI special browser presentation', () => {
  it('maps canonical sidecar category IDs to focused renderers', () => {
    expect(specialCategory('crop-output')).toBe('crop');
    expect(specialCategory('crop-outputs')).toBe('crop');
    expect(specialCategory('mutation-pool')).toBe('cropPool');
    expect(specialCategory('mutation-pools')).toBe('cropPool');
    expect(specialCategory('gt-ore-vein')).toBe('gtOreVein');
    expect(specialCategory('gt-ore-veins')).toBe('gtOreVein');
    expect(specialCategory('gt-small-ore')).toBe('gtSmallOre');
    expect(specialCategory('gt-small-ores')).toBe('gtSmallOre');
    expect(specialCategory('meteor-ritual')).toBe('meteorRitual');
    expect(specialCategory('meteor-rituals')).toBe('meteorRitual');
    expect(specialCategory('loot-bag')).toBe('lootBag');
    expect(specialCategory('lootbags')).toBe('lootBag');
    expect(specialCategory('vending-trade')).toBe('vending');
    expect(specialCategory('vending-trades')).toBe('vending');
    expect(specialCategory('worldgen-loot')).toBe('worldgenLoot');
    expect(specialCategory('gt-ore-processing')).toBe('oreProcessing');
  });

  it('maps directional lookup IDs to their individual NEI tabs', () => {
    expect(specialLookupMatchesView('special:crop:cropsnh-rubyne:recipes', 'crop-output')).toBe(
      true,
    );
    expect(specialLookupMatchesView('special:pool:cropsnh-gray:usages', 'mutation-pool')).toBe(
      true,
    );
    expect(
      specialLookupMatchesView('special:ore-processing:iron:recipes', 'gt-ore-processing'),
    ).toBe(true);
    expect(
      specialLookupMatchesView('special:crop:cropsnh-rubyne:recipes', 'gt-ore-processing'),
    ).toBe(false);
  });

  it('keeps the unreliable ore-processing view disabled', () => {
    expect(isSpecialViewEnabled('gt-ore-processing')).toBe(false);
    expect(isSpecialViewEnabled('crop-output')).toBe(true);
  });

  it('humanizes legacy CropsNH localization keys', () => {
    expect(humanizeSpecialName('cropsnh_crops.aluminiumOreBerry')).toBe('Aluminium Ore Berry');
    expect(humanizeSpecialName('cropsnh_mutationPool.danger')).toBe('Danger');
    expect(humanizeSpecialName('Mutation Pool: cropsnh_mutationPool.oreBerry')).toBe('Ore Berry');
  });

  it('humanizes GT vein and small-ore registry names', () => {
    expect(humanizeGtOreName('GT Ore Vein: ore.mix.copper')).toBe('Copper');
    expect(humanizeGtOreName('GT Small Ore: ore.small.amber')).toBe('Amber');
    expect(humanizeGtOreName('ore.mix.brownLimonite')).toBe('Brown Limonite');
  });

  it('resolves GTNEIOrePlugin dimension-display aliases to real catalog goods', () => {
    const resolver = (id: string) =>
      /blockDimensionDisplay_(?:Ow|Ga|Ne):0$/.test(id)
        ? ({ id, kind: 'item', name: id, mod: 'gtneioreplugin' } as never)
        : undefined;
    expect(gtDimensionDisplayGoodsId('Overworld', resolver)).toBe(
      'i:gtneioreplugin:blockDimensionDisplay_Ow:0',
    );
    expect(gtDimensionDisplayGoodsId('ganymed', resolver)).toBe(
      'i:gtneioreplugin:blockDimensionDisplay_Ga:0',
    );
    expect(gtDimensionDisplayGoodsId('0', resolver)).toBe(
      'i:gtneioreplugin:blockDimensionDisplay_Ow:0',
    );
    expect(gtDimensionDisplayGoodsId('-1', resolver)).toBe(
      'i:gtneioreplugin:blockDimensionDisplay_Ne:0',
    );
  });

  it('keeps the GT stat card aligned with the embedded NEI page structure', async () => {
    const source = await readFile('src/lib/special/VeinSpecialCard.svelte', 'utf8');
    for (const label of ['Primary', 'Secondary', 'Between', 'Sporadic', 'Generated World']) {
      expect(source).toContain(label);
    }
    expect(source).toContain('dimensionGoodsIds');
    expect(source).toMatch(/overflow-x:\s*auto/);
    expect(source).toContain('goods: goodsId ? [{ goodsId, chance }] : []');
    expect(source).toContain('Chances per ore chunk');
    expect(source).not.toContain('dimension-copy');
    expect(source).toContain('smallOreDrops');
    expect(source).toContain('per chunk');
  });

  it('labels machine tabs and keeps variant metadata separators stable', async () => {
    const browser = await readFile('src/lib/recipes/RecipeBrowser.svelte', 'utf8');
    const variants = await readFile('src/lib/catalog/VariantPicker.svelte', 'utf8');
    expect(browser).toContain('class="machine-tab"');
    expect(browser).toContain('class:single-word={!/\\s/.test(tab.label)}');
    expect(browser).toContain('aria-label={tab.label}');
    expect(browser).toContain('recipeTabKey(recipe) === browserState.type');
    expect(variants).toMatch(/\.filter\(Boolean\)\s*\.join\(' · '\)/);
  });

  it('keeps the all-category export beside the direction tabs', async () => {
    const browser = await readFile('src/lib/recipes/RecipeBrowser.svelte', 'utf8');
    const viewTabs = browser.indexOf('<nav class="view-tabs"');
    const categoryExport = browser.search(/class="[^"]*\bcategory-export\b[^"]*"/);
    const machineTabs = browser.indexOf('class="type-row"');
    expect(categoryExport).toBeGreaterThan(viewTabs);
    expect(categoryExport).toBeLessThan(machineTabs);
    expect(browser).toContain('const paneExportLabel = $derived');
    expect(browser).toContain('aria-label={paneExportLabel}');
    expect(browser).toMatch(
      /<pre class="export-filter">\s*"\{exportQuery\(\s*exportPrompt,?\s*\)\}"\s*<\/pre>/,
    );
    expect(browser).toContain(
      'Would you like to download only matching records or all records in this view?',
    );
    expect(browser).toContain(
      'oninput={(event) => updateRecipeQuery((event.currentTarget as HTMLInputElement).value)}',
    );
  });

  it('does not carry a special tab into another item or recipe direction', async () => {
    const state = await readFile('src/lib/recipes/recipeBrowserState.svelte.ts', 'utf8');
    expect(state).toContain('private lastRecipeContextKey: string | undefined;');
    expect(state).toContain('const contextKey = `${repository.datasetId}:${mode}:${selected.id}`;');
    expect(state).toContain("this.specialType = '';");
    expect(state).toContain("this.specialQuery = '';");
    expect(state).toContain("this.specialFilter = '';");
  });

  it('normalizes object-shaped crop soil references without stringifying objects', () => {
    expect(
      toSpecialGoodsList([
        { goodsId: 'i:minecraft:stone:0' },
        { id: 'i:minecraft:dirt:0', label: 'Dirt' },
      ]),
    ).toEqual([
      { goodsId: 'i:minecraft:stone:0' },
      { goodsId: 'i:minecraft:dirt:0', label: 'Dirt' },
    ]);
  });

  it('keeps special goods annotations available to the shared tooltip path', () => {
    expect(
      toSpecialGoods({
        goodsId: 'i:minecraft:iron_ingot:0',
        estimatedAmount: 2,
        tooltipNotes: ['Estimated amount: 2'],
      }),
    ).toMatchObject({
      estimatedAmount: 2,
      tooltipNotes: ['Estimated amount: 2'],
    });
  });

  it('retains category payload fields in search text', () => {
    const record: SpecialRecord = {
      id: 'meteor:iron',
      category: 'meteorRitual',
      title: 'Iron Meteor',
      payload: {
        lpCost: 12_000,
        ritual: 'Meteor Ritual',
        requirements: ['Moon dimension'],
        outputs: [],
      },
    };
    const text = specialSearchText(record);
    expect(text).toContain('12000');
    expect(text).toContain('moon dimension');
  });

  it('bounds large drop tables to one mounted slot page', () => {
    const records = Array.from({ length: 137 }, (_, index) => index);
    expect(boundedSpecialPage(records, 0, 12)).toHaveLength(12);
    expect(boundedSpecialPage(records, 11, 12)).toHaveLength(5);
  });

  it('wraps loot-table names and Fortune summaries instead of ellipsizing them', async () => {
    const source = await readFile('src/lib/special/SpecialGoods.svelte', 'utf8');
    expect(source).toContain('wrapLabels = false');
    expect(source).toContain('class:wrap-labels={wrapLabels}');
    expect(source).toContain('.special-goods.wrap-labels .special-goods-grid');
    expect(source).toMatch(/text-overflow:\s*clip;/);
    expect(source).toMatch(/font-weight:\s*400;/);
    const lootSource = await readFile('src/lib/special/LootBagSpecialCard.svelte', 'utf8');
    expect(lootSource).toContain('joined label="Drops"');
  });

  it('renders world-generation tables as chance grids and vending trades as NEI slots', async () => {
    const worldgenSource = await readFile('src/lib/special/WorldgenLootSpecialCard.svelte', 'utf8');
    expect(worldgenSource).toContain('entry.weight ?? entry.rarity');
    expect(worldgenSource).toContain('Math.max(0, weight) / totalWeight');
    expect(worldgenSource).toContain('table.entries ?? table.items ?? table.drops');
    expect(worldgenSource).toContain('Possible loot');
    expect(worldgenSource).toContain('noun="tables"');

    const vendingSource = await readFile('src/lib/special/VendingSpecialCard.svelte', 'utf8');
    expect(vendingSource).toContain('rawPayload.fromCurrency');
    expect(vendingSource).toContain('rawPayload.fromItems');
    expect(vendingSource).toContain('rawPayload.toItems');
    expect(vendingSource).toContain('trade-layout');
    expect(vendingSource).toContain('Requirements');
    expect(vendingSource).toContain('Better Questing quest');
  });

  it('removes legacy world-generation title prefixes at the card boundary', async () => {
    const source = await readFile('src/lib/special/SpecialCard.svelte', 'utf8');
    expect(source).toContain('^(?:Forge|Twilight) Loot:');
  });

  it('flows meteor focus into outputs and keeps hidden details out of the card', async () => {
    const source = await readFile('src/lib/special/MeteorSpecialCard.svelte', 'utf8');
    expect(source).toContain('meteor-flow-arrow');
    expect(source).toContain('Weighted outputs');
    expect(source).toContain('tooltipNotes');
    expect(source).not.toContain('class="estimated"');
    expect(source).not.toContain('Reagent effects');
  });

  it('supports reusable tooltip notes for special goods', async () => {
    const goodsSource = await readFile('src/lib/special/SpecialGoods.svelte', 'utf8');
    const floatingSource = await readFile('src/lib/tooltips/FloatingCatalogTooltip.svelte', 'utf8');
    const contentSource = await readFile('src/lib/tooltips/CatalogTooltipContent.svelte', 'utf8');
    const tooltipSource = await readFile('src/lib/tooltips/CatalogTooltip.svelte', 'utf8');
    expect(goodsSource).toContain('notes={tooltipNotes}');
    expect(floatingSource).toContain('<CatalogTooltipContent');
    expect(floatingSource).toMatch(/\{action\}\s+\{notes\}/);
    expect(contentSource).toContain('<CatalogTooltip {entry} {action} {notes} {colorScores} />');
    expect(tooltipSource).toContain('notes?: readonly string[];');
    expect(tooltipSource).toContain('class="tooltip-notes"');
  });
});
