import { describe, expect, it } from 'vitest';
import { chainSources, isSourcePage, type ChainSource } from '../src/lib/finder/chainSources';
import { ChainRelevance } from '../src/lib/finder/chainRelevance';
import { RecipeChainGraph, type ChainGraph } from '../src/lib/finder/recipeChain';
import type { PackedSpecialRecord } from '../src/lib/dataset/datasetSchema';
import { dictionary } from './dictionary-names';

const place = (name: string) => `i:gtneioreplugin:blockDimensionDisplay_${name}:0`;
const page = (record: Partial<PackedSpecialRecord>) => record as PackedSpecialRecord;

describe('what the world gives', () => {
  const sources = chainSources([
    page({
      id: 'vein',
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
      id: 'small',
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
    page({
      id: 'common',
      category: 'meteor-ritual',
      payload: {
        focusGoodsId: 'i:test:common:0',
        ores: [
          { goodsId: 'i:gregtech:gt.blockores2:2070', estimatedAmount: 10 },
          { goodsId: 'i:gregtech:gt.blockores2:2089', estimatedAmount: 10 },
        ],
      },
    }),
    page({
      id: 'rich',
      category: 'meteor-ritual',
      payload: {
        focusGoodsId: 'i:test:rich:0',
        ores: [{ goodsId: 'i:gregtech:gt.blockores2:2070', estimatedAmount: 500 }],
      },
    }),
  ]);
  const source = (id: string) => sources.find((one) => one.id === id);

  it('gives the raw ore of a vein, with the nearest place first', () => {
    expect(source('i:gregtech:gt.metaitem.03:5089')).toEqual({
      id: 'i:gregtech:gt.metaitem.03:5089',
      stage: 0,
      places: [place('Ow'), place('Ma')],
      pages: [
        { viewType: 'gt-ore-vein', id: 'vein' },
        { viewType: 'meteor-ritual', id: 'common' },
      ],
      meteors: ['i:test:common:0'],
    });
  });

  it('gives the crushed ore if there are only small ores', () => {
    expect(source('i:gregtech:gt.metaitem.03:5036')).toBeUndefined();
    expect(source('i:gregtech:gt.metaitem.01:5036')).toMatchObject({
      stage: 1,
      small: true,
      pages: [{ viewType: 'gt-small-ore', id: 'small' }],
    });
  });

  it('gives what only meteors bring, the richest meteor first', () => {
    expect(source('i:gregtech:gt.metaitem.03:5070')).toMatchObject({
      places: [],
      meteors: ['i:test:rich:0', 'i:test:common:0'],
      pages: [
        { viewType: 'meteor-ritual', id: 'rich' },
        { viewType: 'meteor-ritual', id: 'common' },
      ],
    });
  });

  it('puts underground fluids at the rocket that reaches them', () => {
    expect(source('f:gregtech:liquid_light_oil')?.stage).toBe(10);
  });

  const collector = (name: string) => `nei-gtnhintergalactic.nei.${name}RecipeHandler`;
  const siphon = collector('GasSiphon');
  const pump = collector('SpacePumpModule');
  const hive = 'nei-net.bdew.neiaddons.forestry.bees.BeeProduceHandler';
  const power = (text: string) => ({ texts: [{ text: 'EU/t:' }, { text }] });

  it('knows what machines gather from other planets, by the power that they draw', () => {
    const pages = chainSources([
      page({ id: 'far', category: pump, productionGoodsIds: ['f:xenon'] }),
      page({
        id: 'hard',
        category: siphon,
        productionGoodsIds: ['f:xenon'],
        payload: power('262,144 (§2§nUV§r)'),
      }),
      page({
        id: 'easy',
        category: siphon,
        productionGoodsIds: ['f:xenon'],
        payload: power('1,024 (§8EV§r)'),
      }),
      page({ category: 'fluid', productionGoodsIds: ['f:oil'], usageGoodsIds: [place('Ow')] }),
      page({ id: 'oil', category: pump, productionGoodsIds: ['f:oil'] }),
    ]);
    const xenon = pages.find(({ id }) => id === 'f:xenon')!;
    expect(xenon).toMatchObject({ stage: 4, places: [] });
    expect(
      xenon.collectors!.map(({ stage, pages }) => [stage, pages.map(({ id }) => id).join()]),
    ).toEqual([
      [4, 'easy,hard'],
      [9, 'far'],
    ]);
    // What is in the ground is there long before the space elevator.
    expect(pages.find(({ id }) => id === 'f:oil')).toMatchObject({
      stage: 0,
      places: [place('Ow')],
      collectors: [{ stage: 9, pages: [{ viewType: pump, id: 'oil' }] }],
    });
  });

  it('knows which bees make a comb', () => {
    const pages = [{ viewType: hive, id: 'queen' }];
    expect(
      chainSources([
        page({ id: 'queen', category: hive, productionGoodsIds: ['i:comb', 'i:minecraft:egg:0'] }),
      ]).filter(({ id, aside }) => id === 'i:comb' && aside),
    ).toEqual([
      { id: 'i:comb', stage: 4, places: [], aside: 'bees', by: 'i:Forestry:apiculture:0', pages },
    ]);
  });

  it('knows what mobs drop whoever kills them, those of the game itself first', () => {
    const drop = (name: string, ...tooltipNotes: string[]) => ({
      goodsId: `i:${name}`,
      amount: 1,
      tooltipNotes,
    });
    const mob = (id: string, mod: string, outputs: object[]) =>
      page({ id, category: 'mob-info', payload: { mod }, outputs });
    const drops = chainSources([
      mob('odd', 'SpecialMobs', [drop('star', '§rChance: 100.00%')]),
      mob('wither', 'minecraft', [
        drop('star', '§rChance: 50.00%'),
        drop('rare', '§rChance: 2.00%'),
        drop('shard', '§rChance: 100.00%', 'Drops only when killed with a scythe'),
      ]),
    ]).filter(({ aside }) => aside === 'mobs');
    expect(drops.map(({ id, pages }) => [id, pages!.map((one) => one.id).join()])).toEqual([
      ['i:star', 'wither,odd'],
    ]);
  });

  it('knows what crops are grown for, and what is sold', () => {
    const seeds = 'i:cropsnh:genericSeed:0:tree';
    const found = chainSources([
      page({
        id: 'tree',
        category: 'crop-output',
        usageGoodsIds: ['i:cropsnh:cropSticks:0', seeds],
        payload: {
          drops: [
            { goodsId: 'i:log', chance: 0.7 },
            { goodsId: 'i:sapling', chance: 0.3 },
          ],
        },
      }),
      page({ id: 'trade', category: 'vending-trade', productionGoodsIds: ['i:log'] }),
    ]).filter(({ aside }) => aside && aside !== 'scrap');
    expect(found.map(({ id, aside, by, byproduct }) => [id, aside, by, byproduct])).toEqual([
      ['i:log', 'crops', seeds, undefined],
      ['i:sapling', 'crops', seeds, true],
      ['i:log', 'trades', 'i:gregtech:gt.blockmachines:2741', undefined],
    ]);
  });

  it('includes what there is everywhere', () => {
    expect(source('f:minecraft:water')).toEqual({ id: 'f:minecraft:water', stage: 0, places: [] });
  });

  it('reads only the pages about ores and fluids', () => {
    expect(isSourcePage('special-gt-ore-vein-root')).toBe(true);
    expect(isSourcePage('special-meteor-ritual-root')).toBe(true);
    for (const category of [siphon, pump, hive, 'crop-output', 'mob-info', 'vending-trade'])
      expect(isSourcePage(`special-${category}-root`)).toBe(true);
    expect(isSourcePage('special-thaumcraft-aspect-000')).toBe(false);
  });
});

/** Recipes as text: items are separated by spaces, fluids start with `f:`. The press is not named. */
function graphOf(rows: Array<[string, string, string?]>, groups: Record<string, string> = {}) {
  const ids: string[] = [];
  const nodes = (text: string) =>
    text.split(' ').map((id) => {
      if (!ids.includes(id)) ids.push(id);
      return ids.indexOf(id);
    });
  const machines = ['Press'];
  const recipes: ChainGraph['recipes'] = rows.map(([inputs, outputs, machine = 'Press'], index) => [
    machines.includes(machine) ? machines.indexOf(machine) : machines.push(machine) - 1,
    index,
    inputs ? nodes(inputs) : [],
    nodes(outputs),
    [],
  ]);
  return new RecipeChainGraph({
    recipes,
    groups: Object.entries(groups).map(([group, items]) => [nodes(group)[0]!, nodes(items)]),
    ids,
    shards: machines.map((machine) => machine.toLowerCase()),
    machines: machines.map((machine) =>
      machine.includes(':') ? machine : `recipeType:gregtech:${machine}`,
    ),
  });
}

async function sourcesOf(
  rows: Array<[inputs: string, outputs: string, machine?: string]>,
  sources: Array<string | ChainSource>,
  output: string,
  late: Record<string, number> = {},
  through?: string,
  groups: Record<string, string> = {},
) {
  const graph = graphOf(rows, groups);
  const all = sources.map((id): ChainSource =>
    typeof id === 'string' ? { id, stage: late[id] ?? 0, places: [place('Ow')] } : id,
  );
  const ways = await graph.sources(all, output, 12, undefined, through);
  return ways.map(({ machine, from, sources, collector, maker }) =>
    [
      sources.map(({ id }) => id).join(' '),
      collector ?? maker?.split(':').at(-1),
      ...(machine?.endsWith(':Press') ? [] : [machine?.split(':').at(-1)]),
      from,
    ]
      .filter(Boolean)
      .join(' < '),
  );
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
      'i:near < i:crushed',
      'i:far < i:c',
    ]);
  });

  it('puts bees and machines in orbit behind every other way', async () => {
    const comb = (id: string): ChainSource => ({ id, stage: 4, places: [], aside: 'bees' });
    const gathered = (places: string[] = []): ChainSource => ({
      id: 'f:gas',
      stage: places.length ? 0 : 8,
      places,
      collectors: [
        { machine: 'siphon', stage: 8, pages: [] },
        { machine: 'pump', stage: 9, pages: [] },
      ],
    });
    const rows: Array<[string, string, string?]> = [
      ['i:own_comb', 'f:gas', 'Extractor'],
      ['i:mixed_comb', 'i:oily_thing', 'Extractor'],
      ['i:oily_thing', 'f:gas', 'Extractor'],
      ['i:ore', 'i:a'],
      ['i:a', 'i:b'],
      ['i:b', 'f:gas'],
      ['f:gas', 'f:product'],
    ];
    const all = ['i:ore', comb('i:own_comb'), comb('i:mixed_comb'), gathered()];
    expect(await sourcesOf(rows, all, 'f:gas')).toEqual([
      'i:ore < i:b',
      'i:own_comb < Extractor',
      'f:gas < siphon',
      'f:gas < pump',
    ]);
    // Nobody waits for them to go on with a gas that they can make.
    expect(await sourcesOf(rows, all, 'f:product')).toEqual(['i:ore < f:gas']);
    // Without any other way, what is in the ground needs no machine in orbit.
    expect(await sourcesOf([['f:gas', 'f:product']], [gathered([place('Ow')])], 'f:gas')).toEqual(
      [],
    );
  });

  it('lists what crops, trades and machines without inputs give behind every other way', async () => {
    const aside = (id: string, kind: ChainSource['aside']): ChainSource => ({
      id,
      stage: 4,
      places: [],
      aside: kind,
      by: `i:${kind}`,
    });
    const rows: Array<[string, string, string?]> = [
      ['i:ore', 'i:a'],
      ['i:a', 'i:metal'],
      ['i:leaf', 'i:metal', 'Hammer'],
      ['i:cell', 'i:metal', 'Extractor'],
      ['', 'f:matter', 'Mass%20Fabrication'],
      ['f:matter', 'i:metal', 'Replicator'],
      ['', 'i:rubble i:metal', 'Void%20Miner'],
      ['', 'i:a i:junk', 'Algae%20Pond'],
    ];
    const all = ['i:ore', aside('i:leaf', 'crops'), aside('i:cell', 'trades')];
    const late = { 'i:ore': 1 };
    expect(await sourcesOf(rows, all, 'i:metal', late)).toEqual([
      'i:ore < i:a',
      'f:matter < Replicator',
      // Its material comes from the crop alone. What is for sale is only of use as it is.
      'i:leaf < Hammer',
      'i:metal < Void%20Miner',
    ]);
    const sold = await sourcesOf(rows, [...all, aside('i:metal', 'trades')], 'i:metal', late);
    expect(sold.slice(-2)).toEqual(['i:metal < i:trades', 'i:metal < Void%20Miner']);
    // Nobody needs any of that for what is at hand from the start.
    expect(await sourcesOf(rows, all, 'i:metal')).not.toContain('i:metal < Void%20Miner');
    expect(await sourcesOf(rows, all, 'f:matter')).toEqual(['f:matter < Mass%20Fabrication']);
    // What lies around, or is made of it, may still be sold.
    const grown: ChainSource = { id: 'i:metal', stage: 0, places: [] };
    expect(await sourcesOf([], [grown], 'i:metal')).toEqual([]);
    const trade = aside('i:metal', 'trades');
    expect(await sourcesOf(rows, [grown, trade], 'i:metal')).toContain('i:metal < i:trades');
    expect(await sourcesOf(rows, ['i:ore', trade], 'i:metal')).toContain('i:metal < i:trades');
  });

  it('lists the lines that nothing dug up leads to, with all that they start with', async () => {
    const scrap = chainSources([]).find(({ aside }) => aside === 'scrap')!;
    const berry: ChainSource = { id: 'i:berry', stage: 4, places: [], aside: 'crops' };
    const flower: ChainSource = { id: 'i:flower', stage: 4, places: [], aside: 'crops' };
    const rows: Array<[string, string, string?]> = [
      ['', 'f:matter', 'Mass%20Fabrication'],
      ['f:amplifier', 'f:matter', 'Mass%20Fabrication'],
      ['i:berry', 'f:amplifier', 'Extractor'],
      ['i:flower', 'f:matter', 'Extractor'],
      [scrap.id, 'f:amplifier', 'Matter%20Amplifier'],
      [`${scrap.id} f:matter`, 'f:amplifier', 'Matter%20Amplifier'],
    ];
    const all = [scrap, berry, flower];
    expect(await sourcesOf(rows, all, 'f:matter')).toEqual([
      'f:matter < Mass%20Fabrication',
      `${scrap.id} i:berry < Mass%20Fabrication < f:amplifier`,
      'i:flower < Extractor',
    ]);
    // The machine does without the matter, so that is no way to come by amplifier.
    expect(await sourcesOf(rows, all, 'f:amplifier')).toEqual([
      `${scrap.id} < Matter%20Amplifier`,
      'i:berry < Extractor',
    ]);
  });

  it('starts with what grows rather than with what only helps, if no ore leads there', async () => {
    const algae: ChainSource = { id: 'i:algae', stage: 1, places: [], aside: 'crops' };
    const rows: Array<[string, string]> = [
      ['i:air', 'f:nitrogen'],
      ...Array.from({ length: 30 }, (_, index): [string, string] => ['f:nitrogen', `i:${index}`]),
      ['i:algae', 'f:gas'],
      ['f:gas f:nitrogen', 'f:acid'],
    ];
    expect(await sourcesOf(rows, ['i:air', algae], 'f:acid')).toEqual(['i:algae < f:gas']);
    expect(await sourcesOf(rows, ['i:air'], 'f:acid')).toEqual(['i:air < f:nitrogen']);
  });

  it('lists the way without a machine from the end of the game, and puts it first', async () => {
    const late = 'Quantum%20Force%20Transformer';
    const line = ['i:shard', 'i:a', 'i:b', 'i:c', 'i:d', 'i:e', 'i:f', 'i:g', 'i:h', 'f:acid'];
    const rows: Array<[string, string, string?]> = [
      ['i:ore', 'i:shard'],
      ['i:shard', 'f:acid', late],
      // So it isn't only made for the line.
      ...['i:1', 'i:2', 'i:3', 'i:4'].map((other): [string, string] => ['i:shard', other]),
      // Each step also takes something.
      ...line.slice(1).flatMap((to, index): Array<[string, string]> => [
        ['i:rock', `i:with-${to}`],
        [`${line[index]} i:with-${to}`, to],
      ]),
    ];
    expect(await sourcesOf(rows, ['i:ore'], 'f:acid')).toEqual([
      'i:ore < i:h',
      `i:ore < ${late} < i:shard`,
    ]);
  });

  it('lists another machine for what an easier one hides, if few have it early', async () => {
    const rows = (machine: string): Array<[string, string, string?]> => [
      ['i:ore', 'i:tungsten'],
      ['i:tungsten', 'i:metal', 'Blast%20Furnace'],
      ['i:tungsten', 'f:tungsten'],
      ['f:tungsten', 'i:tungsten'],
      // Harder to make than what it is added to.
      ['i:cell', 'f:helium'],
      ['f:tungsten f:helium', 'f:metal', machine],
      ['f:metal', 'i:metal'],
      ['i:metal', 'f:metal'],
    ];
    expect(await sourcesOf(rows('Fusion%20Reactor'), ['i:ore'], 'i:metal')).toEqual([
      'i:ore < Blast%20Furnace < i:tungsten',
      'i:ore < Fusion%20Reactor < f:tungsten',
    ]);
    expect(await sourcesOf(rows('Mixer'), ['i:ore'], 'i:metal')).toHaveLength(1);
  });

  it('measures no way by an ore on a far planet', async () => {
    const [own, metal] = ['i:oreMetal', 'i:ingotMetal'];
    const long = Array.from({ length: 11 }, (_, index): [string, string] => [
      `i:${index}`,
      `i:${index + 1}`,
    ]);
    const rows: Array<[string, string]> = [...long, ['i:11', metal], [own, metal]];
    const names = dictionary(own, metal);
    const find = (stage: number) =>
      sourcesOf(rows, [own, 'i:0'], metal, { [own]: stage, 'i:0': 9 }, undefined, names);
    expect(await find(6)).toEqual([own, 'i:0 < i:11']);
    expect(await find(0)).toEqual([own]);
  });

  it('puts mobs first for what they drop, and last for what is made sooner', async () => {
    const drop: ChainSource = { id: 'i:star', stage: 4, places: [], aside: 'mobs', by: 'i:sword' };
    const rows: Array<[string, string]> = [
      ['i:ore', 'i:a'],
      ['i:a', 'i:star'],
    ];
    expect(await sourcesOf(rows, ['i:ore', drop], 'i:star', { 'i:ore': 6 })).toEqual([
      'i:star < i:sword',
      'i:ore < i:a',
    ]);
    expect(await sourcesOf(rows, ['i:ore', drop], 'i:star', { 'i:ore': 1 })).toEqual([
      'i:ore < i:a',
      'i:star < i:sword',
    ]);
    // Where to find it is all there is to say if nothing makes it.
    expect(await sourcesOf([['i:star', 'i:b']], [drop], 'i:star')).toEqual([]);
  });

  it('only lists sources of ways that go through something', async () => {
    const rows: Array<[string, string]> = [
      ['i:near', 'i:metal'],
      ['i:near', 'i:salt'],
      ['i:other', 'i:salt'],
      ['i:salt', 'i:crystal'],
      ['i:crystal', 'i:metal'],
      ['i:else', 'i:metal'],
    ];
    const all = ['i:near', 'i:other', 'i:else'];
    expect(await sourcesOf(rows, all, 'i:metal', {}, 'i:salt')).toEqual([
      'i:near i:other < i:crystal',
    ]);
    expect(await sourcesOf(rows, all, 'i:metal', {}, 'i:unknown')).toEqual([]);
  });

  it('leaves out ways that only mix it into something and take it out again', async () => {
    const [ore, metal] = ['i:oreOsmium', 'i:dustOsmium'];
    const names = dictionary(ore, metal);
    const rows: Array<[string, string, string?]> = [
      ['i:ore', 'i:tungsten'],
      ['i:tungsten', metal],
      ['i:coal', 'i:carbon'],
      ['i:carbon i:tungsten', 'i:carbide'],
      ['i:carbide', 'i:tungsten i:carbon'],
      // Not even the ore of the metal itself goes that way.
      ['', `i:rubble ${ore}`, 'Void%20Miner'],
      [ore, 'i:carbon'],
    ];
    const all = ['i:ore', 'i:coal'];
    const through = (item: string, more: typeof rows = []) =>
      sourcesOf([...rows, ...more], all, metal, {}, item, names);
    expect(await through('i:tungsten')).toEqual(['i:ore < i:tungsten']);
    expect(
      await through('i:solution', [
        [ore, 'i:solution'],
        ['i:solution', metal],
      ]),
    ).toEqual([`${ore} < i:solution`]);
  });

  it('lists the ways to what the best way only takes too, each with the rest of that way', async () => {
    const rows: Array<[string, string, string?]> = [
      ['i:ore', 'i:shard'],
      ['i:shard f:plasma', 'f:gas'],
      ['f:gas f:water', 'f:acid'],
      ['i:stone', 'i:lithium'],
      ['i:lithium', 'f:plasma', 'Fusion'],
      // It also leads to the output by itself, past the line that it belongs to.
      ['f:plasma', 'i:0'],
      ...Array.from({ length: 6 }, (_, index): [string, string] => [
        `i:${index}`,
        `i:${index + 1}`,
      ]),
      ['i:6', 'f:acid'],
    ];
    const all = ['i:ore', 'i:stone', 'f:water'];
    const graph = graphOf(rows);
    const sources = all.map((id): ChainSource => ({ id, stage: 0, places: [place('Ow')] }));
    const linesOf = async (through: string) =>
      (await graph.sources(sources, 'f:acid', 12, undefined, through)).map(({ to, sources }) => [
        to,
        ...sources.map(({ line }) => [...line.steps]),
      ]);
    expect(await linesOf('f:plasma')).toEqual([['f:plasma', [3, 4, 1, 2]]]);
    expect(await linesOf('f:gas')).toEqual([['f:gas', [0, 1, 2]]]);
    // Nobody makes water.
    expect(await linesOf('f:water')).toEqual([[undefined, [2]]]);
  });

  it('lists the line of an ore beside its easiest way', async () => {
    const line = ['mud', 'filtrate', 'chloride'].map((item) => `i:${item}`);
    const rows: Array<[string, string, string?]> = [
      ['i:ore', 'i:froth', 'Flotation'],
      ['i:froth', 'i:metal', 'Furnace'],
      ['i:ore', line[0]!],
      ...line.slice(1).map((made, index): [string, string] => [line[index]!, made]),
      [line.at(-1)!, 'i:metal', 'Electrolyzer'],
    ];
    expect(await sourcesOf(rows, ['i:ore'], 'i:metal')).toEqual([
      'i:ore < Furnace < i:froth',
      'i:ore < Electrolyzer < i:chloride',
    ]);
  });
  it('lists the line that refines an ore to its own metal', async () => {
    const [raw, metal] = ['i:rawOreIron', 'i:dustIron'];
    const names = dictionary(raw, metal);
    const line = ['oxide', 'emulsion', 'solution', 'salt'].map((item) => `i:${item}`);
    // The acid takes more work than the ore.
    const acid = Array.from({ length: 6 }, (_, index) => `i:acid${index}`);
    const rows: Array<[string, string, string?]> = [
      ['i:air', 'i:gas0 i:gas1 i:gas2 i:gas3 i:gas4 i:gas5'],
      ['i:stuff', `${acid[0]!} i:soda i:silicon`],
      ['i:stuff', 'i:powder'],
      ['i:powder', line.at(-1)!],
      [raw, line[0]!],
      // The same shortcut with many gases.
      ...Array.from({ length: 6 }, (_, index): [string, string, string] => [
        `${line[0]!} i:gas${index}`,
        metal,
        'Furnace',
      ]),
      ...acid.slice(1).map((made, index): [string, string] => [acid[index]!, made]),
      [`${line[0]!} ${acid.at(-1)!}`, line[1]!],
      ...line.slice(2).map((made, index): [string, string] => [line[index + 1]!, made]),
      [line.at(-1)!, metal, 'Electrolyzer'],
      [`${line.at(-1)!} i:soda`, `${metal} i:ash`, 'Electrolyzer'],
      [`${line.at(-1)!} i:silicon`, 'i:wafer'],
      [line.at(-1)!, 'i:aer', 'recipeType:thaumcraft:Item%20aspects'],
    ];
    expect(await sourcesOf(rows, [raw], metal, {}, undefined, names)).toEqual([
      `${raw} < Furnace < i:oxide`,
      `${raw} < Electrolyzer < i:salt`,
    ]);
  });
  it('puts sources together whose key step takes the same', async () => {
    const rows: Array<[string, string]> = [
      ['i:own', 'i:metal'],
      ['i:one', 'i:between'],
      ['i:two', 'i:between'],
      ['i:between', 'i:metal'],
    ];
    expect(await sourcesOf(rows, ['i:own', 'i:one', 'i:two'], 'i:metal')).toEqual([
      'i:own < i:own',
      'i:one i:two < i:between',
    ]);
  });

  it('keeps ways apart that turn the same into the metal in different machines', async () => {
    const rows: Array<[string, string, string?]> = [
      ['i:one', 'i:between'],
      ['i:two', 'i:middle'],
      ['i:between', 'i:metal', 'Electrolyzer'],
      ['i:middle', 'i:metal', 'Electrolyzer'],
      ['i:three', 'i:between f:gas'],
      ['f:gas', 'i:metal', 'Fusion%20Reactor'],
    ];
    expect(await sourcesOf(rows, ['i:one', 'i:two', 'i:three'], 'i:metal')).toEqual([
      'i:one i:three < Electrolyzer < i:between',
      'i:two < Electrolyzer < i:middle',
      'i:three < Fusion%20Reactor < f:gas',
    ]);
  });

  it('puts ways together that only differ in the size of the machine', async () => {
    const rows: Array<[string, string, string?]> = [
      ['i:one', 'i:dust'],
      ['i:two', 'i:ingot'],
      ['i:dust', 'i:ingot'],
      ['i:ingot', 'i:dust'],
      ['i:dust', 'i:metal', 'Chemical%20Reactor'],
      ['i:ingot', 'i:metal', 'Large%20Chemical%20Reactor'],
    ];
    expect(await sourcesOf(rows, ['i:one', 'i:two'], 'i:metal')).toEqual([
      'i:one i:two < Chemical%20Reactor < i:dust',
    ]);
  });

  it('names the fluid instead of the cell that it is in', async () => {
    const rows: Array<[string, string, string?]> = [
      ['i:one', 'i:glueCell'],
      ['i:two', 'i:glueCell'],
      ['i:glueCell', 'i:metal i:cell', 'Chemical%20Reactor'],
      ...['glue', 'water', 'air'].flatMap((name): Array<[string, string]> => [
        [`f:${name} i:cell`, `i:${name}Cell`],
        [`i:${name}Cell`, `f:${name} i:cell`],
      ]),
    ];
    expect(await sourcesOf(rows, ['i:one', 'i:two'], 'i:metal')).toEqual([
      'i:one i:two < Chemical%20Reactor < f:glue',
    ]);
  });

  it('leaves out what is only put together while something else is turned into it', async () => {
    const rows: Array<[string, string, string?]> = [
      ['i:stone', 'i:tool', 'Assembler'],
      ['i:ore', 'i:dust'],
      ['i:dust', 'i:tool', 'Electrolyzer'],
    ];
    expect(await sourcesOf(rows, ['i:stone', 'i:ore'], 'i:tool')).toEqual([
      'i:ore < Electrolyzer < i:dust',
    ]);
    expect(await sourcesOf(rows.slice(0, 1), ['i:stone'], 'i:tool')).toEqual(['i:stone']);
  });

  it('puts what is on a far planet behind', async () => {
    const rows: Array<[string, string]> = [
      ['i:planet', 'i:metal'],
      ['i:home', 'i:crushed'],
      ['i:crushed', 'i:metal'],
    ];
    expect(await sourcesOf(rows, ['i:planet', 'i:home'], 'i:metal', { 'i:planet': 9 })).toEqual([
      'i:home < i:crushed',
      'i:planet < i:planet',
    ]);
  });

  it('names the late machine that makes the metal, not the one that shapes it', async () => {
    const rows: Array<[string, string, string?]> = [
      ['i:own', 'i:metal'],
      ['i:other', 'f:other'],
      ['f:other', 'f:metal', 'Fusion%20Reactor'],
      ['f:metal', 'i:metal', 'Vacuum%20Freezer'],
      ['i:metal', 'f:metal'],
    ];
    expect(await sourcesOf(rows, ['i:own', 'i:other'], 'i:metal')).toEqual([
      'i:own < i:own',
      'i:other < Fusion%20Reactor < f:other',
    ]);
  });

  it('names the usual machine too if the rest of the way only shapes the metal', async () => {
    const rows: Array<[string, string, string?]> = [
      ['i:lead', 'i:crushed'],
      ['i:crushed', 'i:nugget', 'Blast%20Furnace'],
      ['i:nugget', 'i:metal', 'Alloy%20Smelter'],
      ['i:metal', 'i:nugget'],
      ['i:other', 'i:a'],
      ['i:a', 'i:b'],
      ['i:b', 'i:metal', 'Electrolyzer'],
    ];
    expect(await sourcesOf(rows, ['i:lead', 'i:other'], 'i:metal')).toEqual([
      'i:lead < Blast%20Furnace < i:crushed',
      'i:other < Electrolyzer < i:b',
    ]);
  });

  it('puts a short way that comes late behind a longer one that comes sooner', async () => {
    const rows: Array<[string, string, string?]> = [
      ['i:meteor', 'i:metal'],
      ['i:other', 'f:a'],
      ['f:a', 'f:b'],
      ['f:b', 'f:c'],
      ['f:c', 'i:metal', 'Fusion%20Reactor'],
    ];
    expect(await sourcesOf(rows, ['i:meteor', 'i:other'], 'i:metal', { 'i:meteor': 6 })).toEqual([
      'i:other < Fusion%20Reactor < f:c',
      'i:meteor < i:meteor',
    ]);
  });

  it('names the machine of a way that a source needs, though an easier one needs another', async () => {
    const rows: Array<[string, string, string?]> = [
      // The metal may be in the leaf, which nobody can make.
      ['i:ore i:leaf', 'f:hot'],
      ['f:hot', 'i:metal', 'Fusion%20Reactor'],
      ['i:ore', 'i:milled'],
      ['i:milled', 'f:froth'],
      ['f:froth', 'i:metal', 'Vacuum%20Furnace'],
    ];
    expect(await sourcesOf(rows, ['i:ore'], 'i:metal')).toEqual([
      'i:ore < Vacuum%20Furnace < f:froth',
    ]);
  });

  it('adds a later machine for what itself comes late, after the sooner one', async () => {
    const rows = (press: string): Array<[string, string, string?]> => [
      ['i:ore', 'i:crushed', 'Macerator'],
      ['i:crushed', 'i:impure', 'Forge%20Hammer'],
      ['i:impure', 'i:dust', 'Centrifuge'],
      ['i:dust', 'i:catalyst', press],
      ['i:catalyst', 'i:infinity', 'Autoclave'],
      ['i:catalyst', 'f:infinity', 'DTPF'],
      ['f:infinity', 'i:infinity', 'Fluid%20Solidifier'],
      ['i:infinity', 'f:infinity', 'Fluid%20Extractor'],
    ];
    expect(await sourcesOf(rows('Neutronium%20Compressor'), ['i:ore'], 'i:infinity')).toEqual([
      'i:ore < Autoclave < i:catalyst',
      'i:ore < DTPF < i:catalyst',
    ]);
    // Who can make it early needs no plasma forge for it.
    expect(await sourcesOf(rows('Press'), ['i:ore'], 'i:infinity')).toEqual([
      'i:ore < Autoclave < i:catalyst',
    ]);
  });

  it('makes nothing by swapping one of a kind for another', async () => {
    const rows: Array<[string, string]> = [
      ['i:ore', 'i:chip'],
      ['o:circuit', 'i:programmed'],
      ['i:programmed', 'i:tube'],
      ['i:resin', 'i:coated'],
      ['i:coated', 'i:board'],
      ['i:board', 'i:tube'],
    ];
    const groups = { 'o:circuit': 'i:chip i:tube' };
    expect(await sourcesOf(rows, ['i:ore', 'i:resin'], 'i:tube', {}, undefined, groups)).toEqual([
      'i:resin < i:board',
    ]);
  });

  it('leaves out the gas that melts something down', async () => {
    const rows: Array<[string, string, string?]> = [
      ['i:salt', 'f:oxygen'],
      ['i:motor f:oxygen', 'i:steel', 'Arc%20Furnace'],
      ['i:iron', 'i:dust'],
      ['i:dust f:oxygen', 'i:steel', 'Blast%20Furnace'],
    ];
    expect(await sourcesOf(rows, ['i:salt', 'i:iron'], 'i:steel')).toEqual([
      'i:iron < Blast%20Furnace < i:dust',
    ]);
  });

  it('takes what is in everything for no less of an alloy', async () => {
    const uses = Array.from({ length: 40 }, (_, index): [string, string] => [
      'i:iron-dust',
      `i:part${index}`,
    ]);
    const alloy: Array<[string, string]> = [
      ['i:iron', 'i:iron-dust'],
      ['i:tree', 'i:wood'],
      ['i:wood', 'i:plank'],
      ['i:plank', 'i:log'],
      ['i:log', 'i:charcoal'],
      ['i:coal', 'i:coal-dust'],
      ['i:charcoal', 'i:coal-dust'],
      ['i:iron-dust i:coal-dust', 'i:steel'],
    ];
    expect(await sourcesOf([...uses, ...alloy], ['i:iron', 'i:tree'], 'i:steel')).toEqual([
      'i:iron < i:iron-dust',
    ]);
  });

  it('lists the ore of the output itself, however late it comes', async () => {
    const [ore, metal] = ['i:rawOreIron', 'i:ingotIron'];
    const names = dictionary(ore, metal);
    const rows: Array<[string, string]> = [
      [ore, metal],
      ['i:gem', metal],
    ];
    expect(await sourcesOf(rows, [ore, 'i:gem'], metal, { [ore]: 12 }, undefined, names)).toEqual([
      'i:gem < i:gem',
      ore,
    ]);
  });

  it('digs an ore up rather than making it', async () => {
    const ore = 'i:rawOreIron';
    const rows: Array<[string, string]> = [
      ['i:sand', ore],
      [ore, 'i:dust'],
      ['i:dust', 'i:metal'],
    ];
    const names = dictionary(ore);
    const found = await sourcesOf(rows, ['i:sand', ore], 'i:metal', {}, undefined, names);
    expect(found).toEqual([`${ore} < i:dust`]);
  });

  it('leaves out what only helps the ore along', async () => {
    const rows: Array<[string, string]> = [
      ['i:ore', 'i:crushed'],
      ['i:crushed', 'i:metal'],
      ['i:crushed f:wash', 'i:purified'],
      ['i:purified', 'i:metal'],
      ['i:reed', 'f:wash'],
    ];
    expect(await sourcesOf(rows, ['i:reed', 'i:ore'], 'i:metal')).toEqual(['i:ore < i:crushed']);
  });

  it('looks past a way that has the metal from a leaf that nobody can make', async () => {
    const rows: Array<[string, string]> = [
      ['i:ore', 'i:crushed'],
      ['i:crushed i:leaf', 'i:metal'],
      ['i:crushed', 'i:dust'],
      ['i:dust', 'i:metal'],
      ['i:cactus', 'f:acid'],
      ['f:acid i:leaf', 'i:metal'],
    ];
    expect(await sourcesOf(rows, ['i:ore', 'i:cactus'], 'i:metal')).toEqual(['i:ore < i:dust']);
  });

  it('makes nothing of what an item is only scanned for', async () => {
    const rows: Array<[string, string, string?]> = [
      ['i:ore', 'i:plate'],
      ['i:plate i:foil', 'i:coil', 'Assembler'],
      ['i:coil', 'i:better', 'Research%20Station'],
      ['i:better', 'i:metal', 'Shredder'],
      ['i:rare', 'i:better'],
      // Only a scanner makes this one.
      ['i:ore', 'i:report', 'Scanner'],
    ];
    expect(await sourcesOf(rows, ['i:ore', 'i:rare'], 'i:metal')).toEqual([
      'i:rare < Shredder < i:better',
    ]);
    expect(await sourcesOf(rows, ['i:ore', 'i:rare'], 'i:report')).toEqual([
      'i:ore < Scanner < i:ore',
    ]);
  });

  it('collects the air of the Nether, though recipes only empty cells of it', async () => {
    const air = 'f:gregtech:netherair';
    const rows: Array<[string, string]> = [
      [`${air} i:cell`, 'i:full'],
      ['i:full', `${air} i:cell`],
      [air, 'f:semifluid'],
    ];
    expect(chainSources([]).find(({ id }) => id === air)).toEqual({
      id: air,
      stage: 1,
      places: [place('Ne')],
    });
    expect(await sourcesOf(rows, [air], 'f:semifluid')).toEqual([`${air} < ${air}`]);
    const ids = [air, 'i:cell', 'i:full', 'f:semifluid', 'f:other'];
    const relevance = new ChainRelevance(
      {
        ids,
        groups: [],
        shards: ['press'],
        recipes: [
          [0, 0, [0, 1], [2], []],
          [0, 1, [2], [0, 1], []],
          [0, 2, [0], [3], []],
          [0, 3, [4, 1], [2], []],
          [0, 4, [2], [4, 1], []],
        ],
      },
      {},
    );
    expect(relevance.effort[3]).toBeLessThan(10);
  });

  it('digs what a meteor brings only if it is an ore that nothing else has', async () => {
    const ids = [
      'i:debris',
      'o:oreDebris',
      'i:glass',
      'i:block',
      'o:oreIron',
      'i:scrap',
      'i:iron',
      'i:raw',
    ];
    const recipes: ChainGraph['recipes'] = [
      [0, 0, [1], [5], []],
      [0, 1, [2], [5], []],
      [0, 2, [4], [6], []],
      [0, 3, [7], [6], []],
      [0, 4, [6], [7], []],
    ];
    const graph = new RecipeChainGraph({
      recipes,
      groups: [
        [1, [0]],
        [4, [3]],
      ],
      ids,
      shards: ['press'],
      machines: ['recipeType:gregtech:Press'],
    });
    const meteor = {
      stage: 6,
      places: [],
      meteors: ['i:focus'],
      pages: [{ viewType: 'a', id: 'b' }],
    };
    const all: ChainSource[] = [
      ...['i:debris', 'i:glass', 'i:block'].map((id) => ({ id, ...meteor })),
      { id: 'i:raw', stage: 0, places: [place('Ow')] },
    ];
    const found = async (output: string) =>
      (await graph.sources(all, output, 12)).flatMap(({ sources }) => sources.map(({ id }) => id));
    expect(await found('i:scrap')).toEqual(['i:debris']);
    expect(await found('i:iron')).toEqual(['i:raw']);
  });

  it('offers planets and meteors for an ore, what comes sooner first', async () => {
    const graph: ChainGraph = {
      recipes: [
        [0, 0, [0], [1], []],
        [1, 1, [2], [3], []],
      ],
      groups: [],
      ids: ['i:raw', 'i:metal', 'i:parts', 'i:late'],
      shards: ['press', 'forge'],
      machines: ['recipeType:gregtech:Press', 'recipeType:gregtech:DTPF'],
    };
    const found = async (stage: number) => {
      const meteors = ['i:late', 'i:parts'];
      const ore: ChainSource = {
        id: 'i:raw',
        stage,
        places: [place('Ow')],
        pages: ['vein', ...meteors].map((id) => ({ viewType: 'page', id })),
        meteors,
      };
      const search = new RecipeChainGraph(graph);
      const [way] = await search.sources([ore], 'i:metal', 12);
      const [source] = way!.sources;
      expect(search.sourceOf('i:raw')!.pages).toEqual(source!.pages);
      return [source!.stage, ...source!.pages!.map(({ id }) => id)];
    };
    expect(await found(0)).toEqual([0, 'vein', 'i:parts', 'i:late']);
    expect(await found(9)).toEqual([6, 'i:parts', 'vein', 'i:late']);
  });

  it('goes through an ore block by what breaking it gives', async () => {
    const [raw, crushed] = ['i:gregtech:gt.metaitem.03:5919', 'i:gregtech:gt.metaitem.01:5919'];
    const block = 'i:gregtech:gt.blockores2:919';
    const rows: Array<[string, string]> = [
      [block, crushed],
      [raw, crushed],
      [crushed, 'i:metal'],
      ['i:other', 'i:metal'],
    ];
    const all = [raw, 'i:other'];
    expect(await sourcesOf(rows, all, 'i:metal', {}, block)).toEqual([`${raw} < ${crushed}`]);
    // No recipe takes a small ore, which drops the crushed form.
    const small = 'i:gregtech:gt.blockores2:16919';
    expect(await sourcesOf(rows, all, 'i:metal', {}, small)).toEqual([`${raw} < ${crushed}`]);
    expect(await sourcesOf(rows, all, 'i:metal', {}, 'i:unknown')).toEqual([]);

    const graph = graphOf(rows);
    const options = { maxDepth: 12, allowExtras: true, through: block };
    expect((await graph.search([raw], ['i:metal'], options))[0]!.status).toBe('found');
    expect((await graph.search(['i:other'], ['i:metal'], options))[0]!.status).toBe('not-found');
    const source = { id: raw, stage: 0, places: [place('Ow')] };
    expect(await graph.sources([source], block, 12)).toEqual([]);
    expect(graph.sourceOf(block)).toEqual(source);
  });

  it('lists a source only for the ingredient that it gives', async () => {
    const rows: Array<[string, string, string]> = [
      ['i:oreA', 'i:gem', 'Press'],
      ['i:oreB', 'i:lump', 'Press'],
      ['i:lump', 'i:star', 'Press'],
      ['i:gem i:star', 'i:ingot', 'Fusion%20Reactor'],
    ];
    expect(await sourcesOf(rows, ['i:oreA', 'i:oreB'], 'i:ingot')).toEqual([
      'i:oreB < Fusion%20Reactor < i:star',
    ]);
  });

  it('finds nothing for what nothing gives', async () => {
    expect(await sourcesOf([['i:ore', 'i:dust']], ['i:ore'], 'i:unknown')).toEqual([]);
  });
});
