import { describe, expect, it } from 'vitest';
import type { PackedRecipe, PackedRecipeType } from '../src/lib/dataset/datasetSchema';
import { recipeDimensions } from '../src/lib/recipes/recipeMaterialization';

const grid = (columns: number, rows: number) => ({ columns, rows });
const io = (kind: 'item' | 'fluid', slot: number) => ({ kind, goodsId: 'x', slot, amount: 1 });
const recipe = (inputs: object[], outputs: object[]) =>
  ({ inputs, outputs }) as unknown as PackedRecipe;
const declared = (
  itemInputs: object,
  fluidInputs: object,
  itemOutputs: object,
  fluidOutputs: object,
) =>
  ({
    itemInputs,
    fluidInputs,
    itemOutputs,
    fluidOutputs,
  }) as unknown as PackedRecipeType['dimensions'];

describe('recipe grids', () => {
  it('keeps the declared grids when everything fits', () => {
    const slots = declared(grid(3, 2), grid(1, 1), grid(3, 1), grid(0, 0));
    expect(recipeDimensions(recipe([io('item', 5)], [io('item', 0)]), slots)).toEqual(slots);
  });

  it('adds rows when a recipe has more goods than slots', () => {
    const slots = declared(grid(1, 1), grid(0, 0), grid(9, 8), grid(0, 0));
    const voidMiner = recipe([io('item', 0)], [io('item', 330)]);
    expect(recipeDimensions(voidMiner, slots).itemOutputs).toEqual(grid(9, 37));
  });

  it('shows a fuel cell in place of the fluid slot it does not use', () => {
    const slots = declared(grid(0, 0), grid(1, 1), grid(0, 0), grid(1, 1));
    expect(recipeDimensions(recipe([io('item', 0)], [io('item', 0)]), slots)).toEqual(
      declared(grid(1, 1), grid(0, 0), grid(1, 1), grid(0, 0)),
    );
  });
});
