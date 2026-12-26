import { describe, expect, it } from 'vitest';
import type { GtRecipeCategorySource, NeiHandlerSource } from '../tools/data-export/special';
import type { DecodedRepository } from '../tools/pack-builder/model';
import { linkNeiHandlers } from '../tools/pack-builder/neiHandlers';

describe('GregTech recipe categories', () => {
  const map = 'gt.recipe.arcfurnace';
  const category = 'gt.recipe.category.arc_furnace_recycling';
  const typeId = 'recipeType:gregtech:Arc%20Furnace';

  it('finds the recipes of a machine that draws several amperes', () => {
    const handlers = [
      { id: 'furnace', name: 'Arc Furnace', gtRecipeMap: map, gtCategory: map },
      { id: 'recycling', name: 'Arc Furnace Recycling', gtRecipeMap: map, gtCategory: category },
    ] as unknown as NeiHandlerSource[];
    const recipe = (id: string, amperage: number) => ({
      id,
      recipeTypeId: typeId,
      inputs: [{ kind: 'item', goodsId: 'i:test:rotor', slot: 0, amount: 1, probability: 1 }],
      outputs: [{ kind: 'item', goodsId: 'i:test:ingot', slot: 0, amount: 4, probability: 1 }],
      gt: { voltage: 30, amperage, durationTicks: 98 },
    });
    const repository = {
      recipeTypes: [{ id: typeId }],
      recipes: [recipe('recycled', 3), recipe('other', 1)],
      oreDictionaries: [],
      ingredientGroups: [],
    } as unknown as DecodedRepository;
    // The game gives the power of all amperes together.
    const categories = [
      {
        recipeMap: map,
        category,
        recipes: [
          {
            duration: 98,
            eut: 90,
            hidden: false,
            itemInputs: [['i:test:rotor', 1]],
            itemOutputs: [['i:test:ingot', 4]],
            fluidInputs: [],
            fluidOutputs: [],
          },
        ],
      },
    ] as unknown as GtRecipeCategorySource[];
    const { recipeHandlerIds, report } = linkNeiHandlers(handlers, categories, repository);
    expect([...recipeHandlerIds]).toEqual([['recycled', 'recycling']]);
    expect(report.categoryRecipes[category]).toEqual({ expected: 1, matched: 1, ambiguous: 0 });
  });
});
