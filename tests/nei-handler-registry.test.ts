import { describe, expect, it } from 'vitest';
import type { PackedNeiHandler } from '../src/lib/dataset/datasetSchema';
import { familiarMaterialGroups, NeiHandlerRegistry } from '../src/lib/recipes/neiHandlerRegistry';

it('expands familiar GT material forms without mixing materials or treating plates as ingots', () => {
  expect(familiarMaterialGroups(['o:ingotSteel', 'o:plateSteel'])).toEqual(['o:nuggetSteel']);
  expect(familiarMaterialGroups(['o:dustTinyCopper'])).toEqual([
    'o:dustCopper',
    'o:dustSmallCopper',
  ]);
  expect(familiarMaterialGroups(['o:nuggetIron'])).toEqual(['o:ingotIron']);
});

function handler(
  id: string,
  order: number,
  craftingRank: number | undefined,
  extra: Partial<PackedNeiHandler> = {},
): PackedNeiHandler {
  return {
    id,
    class: `test.${id}`,
    key: id,
    name: extra.name ?? id,
    recipeName: extra.recipeName ?? id,
    order,
    hidden: false,
    glyph: id.slice(0, 2),
    width: 166,
    height: 65,
    yShift: 0,
    maxRecipesPerPage: 1,
    allRecipes: 1,
    catalystGoodsIds: [],
    recipeTypeIds: [],
    ...(craftingRank === undefined ? {} : { craftingRank, usageRank: craftingRank }),
    ...extra,
  };
}

it('matches only visible HTGR inputs without hiding other machine circuits', () => {
  const registry = new NeiHandlerRegistry([
    handler('reactor', 0, 0, { gtRecipeMap: 'kubatech.htgrrecipes', recipeTypeIds: ['htgr'] }),
  ]);
  const circuit = 'i:gregtech:gt.integrated_circuit:1';
  expect(registry.acceptsUsage({ typeId: 'htgr' }, circuit)).toBe(false);
  expect(registry.acceptsUsage({ typeId: 'htgr' }, 'i:example:fuel:0')).toBe(true);
  expect(registry.acceptsUsage({ typeId: 'assembler' }, circuit)).toBe(true);
});

// Orders and query positions from the GTNH 2.9.2 capture (handlerordering.csv).
const steel = [
  handler('smelting', 0, 0),
  handler('gt.recipe.blastfurnace', 0, 120, { recipeTypeIds: ['bf'] }),
  handler('blasting', 0, 3),
  handler('gt.recipe.arcfurnace', 0, 140, {
    gtRecipeMap: 'gt.recipe.arcfurnace',
    gtCategory: 'gt.recipe.arcfurnace',
    recipeTypeIds: ['arc'],
  }),
  handler('gt.recipe.category.arc_furnace_recycling', 40, 260, {
    gtRecipeMap: 'gt.recipe.arcfurnace',
    gtCategory: 'gt.recipe.category.arc_furnace_recycling',
    recipeTypeIds: ['arc'],
  }),
  handler('neicustomdiagram.diagramgroup.forge.worldgenloot', 100, 300),
  handler('infernal', 2, 200),
];

describe('NEI handler registry', () => {
  const registry = new NeiHandlerRegistry(steel, { jeiStyleRecipeCatalysts: 1 });

  it('sorts by handlerordering.csv, then by NEI query position', () => {
    const tabs = registry.tabs(
      'recipes',
      steel.map((value) => ({ key: value.id, count: 1 })),
    );
    expect(tabs.map((tab) => tab.key)).toEqual([
      'smelting',
      'blasting',
      'gt.recipe.blastfurnace',
      'gt.recipe.arcfurnace',
      'infernal',
      'gt.recipe.category.arc_furnace_recycling',
      'neicustomdiagram.diagramgroup.forge.worldgenloot',
    ]);
  });

  it('drops empty, hidden and direction-less handlers and merges duplicate sources', () => {
    const local = new NeiHandlerRegistry([
      handler('a', 0, 1),
      handler('hidden', 0, 0, { hidden: true }),
      handler('usageOnly', 0, undefined, { usageRank: 4 }),
    ]);
    const tabs = local.tabs('recipes', [
      { key: 'a', count: 2 },
      { key: 'a', count: 3 },
      { key: 'hidden', count: 9 },
      { key: 'usageOnly', count: 1 },
      { key: 'missing', count: 1 },
      { key: 'zero', count: 0 },
    ]);
    expect(tabs).toEqual([expect.objectContaining({ key: 'a', count: 5, label: 'a', glyph: 'a' })]);
    expect(local.tabs('usages', [{ key: 'usageOnly', count: 1 }]).map((tab) => tab.key)).toEqual([
      'usageOnly',
    ]);
  });

  it('opens a handler without a usage lookup only for its catalysts', () => {
    const local = new NeiHandlerRegistry([handler('aspects', 0, 0, { recipesOnly: true })]);
    const source = { key: 'aspects', count: 3 };
    expect(local.tabs('recipes', [source])).toHaveLength(1);
    expect(local.tabs('usages', [source])).toEqual([]);
    expect(local.tabs('usages', [{ ...source, catalyst: true }])).toHaveLength(1);
  });

  it('resolves recipes through their GT category handler before their type', () => {
    expect(registry.handlerForRecipe({ typeId: 'arc' })?.id).toBe('gt.recipe.arcfurnace');
    expect(
      registry.handlerForRecipe({
        typeId: 'arc',
        neiHandlerId: 'gt.recipe.category.arc_furnace_recycling',
      })?.id,
    ).toBe('gt.recipe.category.arc_furnace_recycling');
  });

  it('applies catalyst usages only with JEI-style catalysts enabled', () => {
    const machine = [
      handler('mac', 0, 1, { catalystGoodsIds: ['i:gregtech:gt.blockmachines:301'] }),
    ];
    expect(
      new NeiHandlerRegistry(machine, { jeiStyleRecipeCatalysts: 1 })
        .catalystHandlers('i:gregtech:gt.blockmachines:301', 'usages')
        .map((value) => value.id),
    ).toEqual(['mac']);
    expect(
      new NeiHandlerRegistry(machine, { jeiStyleRecipeCatalysts: 0 }).catalystHandlers(
        'i:gregtech:gt.blockmachines:301',
        'usages',
      ),
    ).toEqual([]);
    expect(
      new NeiHandlerRegistry(machine, { jeiStyleRecipeCatalysts: 1 }).catalystHandlers(
        'i:gregtech:gt.blockmachines:301',
        'recipes',
      ),
    ).toEqual([]);
  });

  it('reports the legacy order without a registry', () => {
    expect(new NeiHandlerRegistry(undefined).order).toBe('legacy-tab-order');
    expect(registry.order).toBe('nei-registry');
  });
});
