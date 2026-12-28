import { describe, expect, it } from 'vitest';
import type { PackedRecipe } from '../src/lib/dataset/datasetSchema';
import { gainsPart } from '../tools/shared-store/gains';

type Amounts = Record<string, number | [amount: number, probability: number]>;
const side = (amounts: Amounts) =>
  Object.entries(amounts).map(([goodsId, value]) => {
    const [amount, probability] = typeof value === 'number' ? [value, 1] : value;
    return { goodsId, amount, probability };
  });
const gainsOf = async (...recipes: Array<[inputs: Amounts, outputs: Amounts]>) => {
  const records = recipes.map(([inputs, outputs]) => ({
    inputs: side(inputs),
    outputs: side(outputs),
  }));
  const { gains } = await gainsPart(
    [records as unknown as PackedRecipe[]],
    (recipes) => Promise.resolve({ recipes }),
    { groups: [{ id: 'dustEuropium', members: ['europium'] }] },
  );
  return gains.map(({ item, first, last }) => [item, first[1], last[1]]);
};

describe('recipes that multiply an ingredient', () => {
  it('finds two recipes that give more of it than the first one takes', async () => {
    expect(
      await gainsOf(
        [{ trioxide: 5, dustEuropium: 1 }, { monoxide: 6 }],
        [
          { monoxide: 2, 'i:IC2:itemCellEmpty:0': 1 },
          { europium: 1, oxygen: 1 },
        ],
      ),
    ).toEqual([['europium', 0, 1]]);
  });
  it('leaves out what only gives it back, also on average', async () => {
    expect(
      await gainsOf([{ iron: 2, wood: 1 }, { sword: 1 }], [{ sword: 1 }, { iron: 2 }]),
    ).toEqual([]);
    expect(await gainsOf([{ seed: 1, water: 1 }, { seed: [2, 0.5] }])).toEqual([]);
  });
  it('finds a single recipe that does', async () => {
    expect(await gainsOf([{ yogurt: 1, milk: 1 }, { yogurt: 2 }])).toEqual([['yogurt', 0, 0]]);
  });
});
