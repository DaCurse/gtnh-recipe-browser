import { describe, expect, it } from 'vitest';
import { chainSources, isSourcePage, type ChainSource } from '../src/lib/finder/chainSources';
import { RecipeChainGraph, type ChainGraph } from '../src/lib/finder/recipeChain';
import type { PackedSpecialRecord } from '../src/lib/dataset/datasetSchema';

const place = (name: string) => `i:gtneioreplugin:blockDimensionDisplay_${name}:0`;
const page = (record: Partial<PackedSpecialRecord>) => record as PackedSpecialRecord;

describe('what the world gives', () => {
  const sources = chainSources([
    page({
      category: 'gt-ore-vein',
      payload: {
        dimensionGoodsIds: { Mars: place('Ma'), Overworld: place('Ow') },
        layers: [
          {
            oreGoodsId: 'i:gregtech:gt.blockores:89',
            goodsIds: ['i:gregtech:gt.blockores:89', 'i:gregtech:gt.metaitem.03:5089'],
          },
        ],
      },
    }),
    page({
      category: 'gt-small-ore',
      payload: {
        dimensionGoodsIds: { Nether: place('Ne') },
        goodsIds: ['i:gregtech:gt.metaitem.03:5036', 'i:gregtech:gt.metaitem.01:5036'],
      },
    }),
    page({
      category: 'fluid',
      productionGoodsIds: ['f:gregtech:liquid_light_oil'],
      usageGoodsIds: [place('TE')],
    }),
  ]);
  const source = (id: string) => sources.find((one) => one.id === id);

  it('gives the raw ore of a vein, with the nearest place first', () => {
    expect(source('i:gregtech:gt.metaitem.03:5089')).toEqual({
      id: 'i:gregtech:gt.metaitem.03:5089',
      stage: 0,
      places: [place('Ow'), place('Ma')],
    });
  });

  it('gives the crushed ore if there are only small ores', () => {
    expect(source('i:gregtech:gt.metaitem.03:5036')).toBeUndefined();
    expect(source('i:gregtech:gt.metaitem.01:5036')?.stage).toBe(1);
  });

  it('puts underground fluids at the rocket that reaches them', () => {
    expect(source('f:gregtech:liquid_light_oil')?.stage).toBe(10);
  });

  it('includes what there is everywhere', () => {
    expect(source('f:minecraft:water')).toEqual({ id: 'f:minecraft:water', stage: 0, places: [] });
  });

  it('reads only the pages about ores and fluids', () => {
    expect(isSourcePage('special-gt-ore-vein-000')).toBe(true);
    expect(isSourcePage('special-thaumcraft-aspect-000')).toBe(false);
  });
});

/** Recipes as text: items are separated by spaces, fluids start with `f:`. */
async function sourcesOf(
  rows: Array<[inputs: string, outputs: string]>,
  sources: string[],
  output: string,
  late: Record<string, number> = {},
) {
  const ids: string[] = [];
  const nodes = (text: string) =>
    text.split(' ').map((id) => {
      if (!ids.includes(id)) ids.push(id);
      return ids.indexOf(id);
    });
  const recipes: ChainGraph['recipes'] = rows.map(([inputs, outputs], index) => [
    0,
    index,
    nodes(inputs),
    nodes(outputs),
    [],
  ]);
  const graph = new RecipeChainGraph({
    recipes,
    groups: [],
    ids,
    shards: ['press'],
    machines: ['recipeType:gregtech:Press'],
  });
  const all = sources.map((id): ChainSource => ({
    id,
    stage: late[id] ?? 0,
    places: [place('Ow')],
  }));
  return (await graph.sources(all, output, 12)).map(({ id }) => id);
}

describe('where something comes from', () => {
  it('works back through the recipes, the shortest way first', async () => {
    const rows: Array<[string, string]> = [
      ['i:near', 'i:crushed'],
      ['i:crushed', 'i:metal'],
      ['i:far', 'i:a'],
      ['i:a', 'i:b'],
      ['i:b', 'i:c'],
      ['i:c', 'i:metal'],
      ['i:else', 'i:other'],
    ];
    expect(await sourcesOf(rows, ['i:far', 'i:near', 'i:else'], 'i:metal')).toEqual([
      'i:near',
      'i:far',
    ]);
  });

  it('puts what is on a far planet behind', async () => {
    const rows: Array<[string, string]> = [
      ['i:planet', 'i:metal'],
      ['i:home', 'i:crushed'],
      ['i:crushed', 'i:metal'],
    ];
    expect((await sourcesOf(rows, ['i:planet', 'i:home'], 'i:metal', { 'i:planet': 9 }))[0]).toBe(
      'i:home',
    );
  });

  it('leaves out what only helps the ore along', async () => {
    const rows: Array<[string, string]> = [
      ['i:ore', 'i:crushed'],
      ['i:crushed', 'i:metal'],
      ['i:crushed f:wash', 'i:purified'],
      ['i:purified', 'i:metal'],
      ['i:reed', 'f:wash'],
    ];
    expect(await sourcesOf(rows, ['i:reed', 'i:ore'], 'i:metal')).toEqual(['i:ore']);
  });

  it('finds nothing for what nothing gives', async () => {
    expect(await sourcesOf([['i:ore', 'i:dust']], ['i:ore'], 'i:unknown')).toEqual([]);
  });
});
