import { describe, expect, it } from 'vitest';
import { materialsOf } from '../src/lib/finder/chainMaterials';
import { ChainRelevance } from '../src/lib/finder/chainRelevance';
import { RecipeChainGraph, type ChainGraph } from '../src/lib/finder/recipeChain';
import { machineStages } from '../tools/build-machine-stages';
import { dictionary } from './dictionary-names';

type Row = [inputs: string, outputs: string, machine?: string, chances?: number[]];

/** Recipes as text: items are separated by spaces, fluids start with `f:`. */
function graphOf(rows: Row[], groups: Record<string, string> = {}) {
  const ids: string[] = [];
  const node = (id: string) => {
    if (!ids.includes(id)) ids.push(id);
    return ids.indexOf(id);
  };
  const nodes = (text: string) => text.split(' ').filter(Boolean).map(node);
  const machines = [...new Set(rows.map(([, , machine = 'Press']) => machine))];
  const recipes: ChainGraph['recipes'] = rows.map(
    ([inputs, outputs, machine = 'Press', chances], index) => [
      machines.indexOf(machine),
      index,
      nodes(inputs),
      nodes(outputs),
      [],
      chances,
    ],
  );
  return {
    recipes,
    groups: Object.entries(groups).map(([group, items]): [number, number[]] => [
      node(group),
      nodes(items),
    ]),
    ids,
    shards: machines,
    machines: machines.map((machine) => `recipeType:gregtech:${encodeURIComponent(machine)}`),
  };
}

async function routes(
  rows: Row[],
  from: string,
  to: string,
  groups?: Record<string, string>,
  gains: Array<[item: string, first: number, last: number]> = [],
  routeLimit = 10,
) {
  const data = graphOf(rows, groups);
  const graph = new RecipeChainGraph({
    ...data,
    gains: gains.map(([item, first, last]) => [data.ids.indexOf(item), first, last]),
  });
  const [path] = await graph.search(from.split(' '), [to], {
    maxDepth: 12,
    allowExtras: true,
    routeLimit,
  });
  if (path!.status !== 'found') return [];
  return [path!.steps, ...(path!.alternatives ?? [])].map((steps) =>
    steps.map(({ record }) => record),
  );
}

/** The routes from one item to another that go through a third, as their recipes. */
async function through(rows: Row[], from: string, middle: string, to: string) {
  const [path] = await new RecipeChainGraph(graphOf(rows)).search([from], [to], {
    maxDepth: 12,
    allowExtras: true,
    through: middle,
  });
  if (path!.status !== 'found') return [];
  return [path!.steps, ...(path!.alternatives ?? [])].map((steps) =>
    steps.map(({ record }) => record),
  );
}

/** Recipes that make something common, as water or oxygen is in the game. */
const uses = (item: string, count = 300) =>
  Array.from({ length: count }, (_, index): Row => [`${item} other${index}`, `thing${index}`]);

/** A cell takes many fluids. That is what tells it from a dust that a fluid joins. */
const otherCells = ['x', 'y', 'z'].flatMap((name): Row[] => [
  [`f:${name} cell`, `${name}Cell`, 'Canner'],
  [`${name}Cell`, `f:${name} cell`, 'Canner'],
]);

describe('recipe chains through something', () => {
  const rows: Row[] = [
    ['ore', 'metal'],
    ['ore', 'salt'],
    ['salt', 'crystal'],
    ['crystal', 'metal'],
  ];
  it('only finds ways that go through it, however long', async () => {
    expect((await routes(rows, 'ore', 'metal'))[0]).toEqual([0]);
    expect(await through(rows, 'ore', 'crystal', 'metal')).toEqual([[1, 2, 3]]);
    expect(await through(rows, 'ore', 'thing', 'metal')).toEqual([]);
  });

  it('never gets there by way of the target', async () => {
    const beyond: Row[] = [
      ['ore', 'metal'],
      ['metal', 'salt'],
      ['salt', 'metal'],
    ];
    expect(await through(beyond, 'ore', 'salt', 'metal')).toEqual([]);
  });

  it('takes any form of the material', async () => {
    const forms: Row[] = [
      ['ore', 'metal'],
      ['ore', 'dust'],
      ['dust', 'f:melt', 'Fluid Extractor'],
      ['f:melt', 'dust', 'Fluid Solidifier'],
      ['dust', 'metal', 'Electrolyzer'],
    ];
    expect(await through(forms, 'ore', 'f:melt', 'metal')).toEqual([[1, 4]]);
  });

  it('counts what a step takes beside, but goes through it rather than that', async () => {
    const beside: Row[] = [
      ['ore', 'metal'],
      ['ore f:acid', 'salt'],
      ['salt', 'metal'],
    ];
    expect((await through(beside, 'ore', 'f:acid', 'metal'))[0]).toEqual([1, 2]);
    const both: Row[] = [...beside, ['ore', 'f:acid'], ['f:acid', 'melt'], ['melt', 'metal']];
    expect((await through(both, 'ore', 'f:acid', 'metal'))[0]![0]).toBe(3);
  });

  it('does not take a finished part for the metal that it is made of', async () => {
    const parts: Row[] = [
      ['ingot', 'casing', 'Assembler'],
      ['casing', 'ingot', 'Macerator'],
      ['wire casing', 'hull', 'Assembler'],
      ['ore', 'wire'],
      ['ore', 'ingot'],
    ];
    for (const route of await through(parts, 'ore', 'ingot', 'hull')) expect(route).toContain(4);
  });
});

describe('recipe chain relevance', () => {
  it('sees the forms of a material as one, and keeps other materials apart', () => {
    const graph = graphOf([
      ['ingot', 'dust'],
      ['dust', 'ingot'],
      ['ingot', 'rod'],
      ['rod', 'dust'],
      ['ingot coal', 'steel'],
      ['f:water cell', 'waterCell'],
      ['waterCell', 'f:water cell'],
      ['f:water', 'f:hydrogen f:oxygen'],
      ['f:hydrogen cell', 'hydrogenCell'],
      ['hydrogenCell', 'f:hydrogen cell'],
      ...otherCells,
      ['f:oxygen iron', 'rust'],
      ['rust', 'f:oxygen iron'],
      ['f:hydrogen f:chlorine', 'f:acid'],
      ['f:acid', 'f:hydrogen f:chlorine'],
    ]);
    const { family } = materialsOf(graph);
    const of = (id: string) => family[graph.ids.indexOf(id)];
    expect(of('dust')).toBe(of('ingot'));
    expect(of('rod')).toBe(of('ingot'));
    expect(of('steel')).not.toBe(of('ingot'));
    expect(of('waterCell')).toBe(of('f:water'));
    expect(of('cell')).not.toBe(of('f:water'));
    expect(of('f:hydrogen')).not.toBe(of('f:water'));
    expect(of('rust')).not.toBe(of('f:oxygen'));
    expect(of('f:acid')).not.toBe(of('f:hydrogen'));
    expect(of('f:acid')).not.toBe(of('f:chlorine'));
  });

  it('prefers to work the material with oxygen over leaving it for its oxygen', async () => {
    const [first] = await routes(
      [
        ['ore', 'f:oxygen'],
        ['f:oxygen compound', 'product'],
        ['ore f:oxygen', 'oxide'],
        ['oxide', 'pure'],
        ['pure', 'product'],
        ...uses('f:oxygen'),
      ],
      'ore',
      'product',
    );
    expect(first).toEqual([2, 3, 4]);
  });

  it('still goes through something common when that is the only way', async () => {
    const found = await routes(
      [['ore', 'f:oxygen'], ['f:oxygen compound', 'product'], ...uses('f:oxygen')],
      'ore',
      'product',
    );
    expect(found).toEqual([[0, 1]]);
  });

  it('puts machines of the early game before endgame ones', async () => {
    const [first] = await routes(
      [
        ['dust', 'product', 'Quantum Force Transformer'],
        ['dust acid', 'solution', 'Chemical Reactor'],
        ['solution', 'product', 'Distillery'],
      ],
      'dust',
      'product',
    );
    expect(first).toEqual([1, 2]);
  });

  it('shapes every part from the material at hand', async () => {
    const [first] = await routes(
      [
        ['ingot', 'plate'],
        ['ingot', 'rod'],
        ['plate', 'ingot'],
        ['rod', 'ingot'],
        ['rod glue', 'frame'],
        ['plate frame rod', 'casing'],
      ],
      'ingot',
      'casing',
    );
    expect([...first!].sort()).toEqual([0, 1, 4, 5]);
    expect(first!.at(-1)).toBe(5);
  });

  it('does not go on with an ingredient that a recipe gives back', async () => {
    const rows: Row[] = [
      ['ingot stick', 'hoe'],
      ['hoe', 'pulp'],
      ['stick', 'pulp'],
      ['pulp resin', 'board'],
    ];
    expect(await routes(rows, 'ingot', 'board')).toEqual([]);
    expect((await routes(rows, 'stick', 'board'))[0]).toEqual([2, 3]);
  });

  it('does not take what an emptied cell can hold next for the ingredient', async () => {
    const rows: Row[] = [
      ['f:gas hydrogenCell', 'f:refined cell'],
      ['f:refined', 'f:helium'],
      ['hydrogenCell', 'f:hydrogen cell'],
      ['f:hydrogen cell', 'hydrogenCell'],
      ['cell', 'airCell'],
      ['airCell', 'f:air cell'],
      ['f:air cell', 'airCell'],
      ['f:air', 'f:helium'],
      ...otherCells,
    ];
    // Not the borrowed cell either, which would go on as [0, 4, 5, 7].
    expect(await routes(rows, 'f:gas', 'f:helium')).toEqual([[0, 1]]);
  });

  it('keeps the recipe without a cell when the one with a cell is ruled out', async () => {
    const rows: Row[] = [
      ['f:phenol cell', 'f:hydrogen oxygenCell', 'Electrolyzer'],
      ['f:phenol', 'f:hydrogen f:oxygen', 'Fusion Reactor'],
      ['cell', 'airCell'],
      ['airCell', 'f:hydrogen'],
      ...otherCells,
    ];
    expect((await routes(rows, 'f:phenol', 'f:hydrogen'))[0]).toEqual([1]);
  });
  it('says when even the best route is far-fetched', async () => {
    const steps = (count: number) =>
      Array.from({ length: count }, (_, index): Row => [`m${index} odd${index}`, `m${index + 1}`]);
    const search = async (count: number) => {
      const graph = new RecipeChainGraph(graphOf(steps(count)));
      const options = { maxDepth: 32, allowExtras: true };
      return (await graph.search(['m0'], [`m${count}`], options))[0]!;
    };
    expect(await search(2)).toMatchObject({ status: 'found', farFetched: false });
    expect(await search(20)).toMatchObject({ status: 'found', farFetched: true });
  });

  it('makes a cheap ingredient itself if the player has what it is made from', async () => {
    const rows: Row[] = [
      ['calcite', 'calcium f:oxygen'],
      ['bone', 'calcium'],
      ['phosphate calcium', 'fertilizer'],
      ...uses('calcium'),
    ];
    expect((await routes(rows, 'phosphate calcite', 'fertilizer'))[0]).toEqual([0, 2]);
    expect((await routes(rows, 'phosphate', 'fertilizer'))[0]).toEqual([2]);
  });

  it('does not show the same material in other forms as another way', async () => {
    const rows: Row[] = [
      ['f:iron', 'ingot'],
      ['f:iron', 'block'],
      ['ingot', 'dust'],
      ['block', 'dust'],
      ['dust', 'ingot'],
      ['ingot', 'f:iron'],
      ['ingot', 'block'],
      ['block', 'ingot'],
      ['ingot feather', 'wand'],
      ['wand', 'dust'],
    ];
    expect(await routes(rows, 'f:iron', 'dust', {}, [], 25)).toEqual([
      [0, 2],
      [0, 8, 9],
    ]);
  });

  it('knows recycling by what NEI lists as such', async () => {
    const rows: Row[] = [
      ['iron', 'plate', 'Bending Machine'],
      ['plate', 'iron', 'Macerator'],
      ['plate', 'bucket', 'Bending Machine'],
      ['bucket', 'dust', 'Macerator'],
      ['dust', 'other'],
      ['iron', 'a'],
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'd'],
      ['d', 'dust'],
    ];
    const first = async (recycling?: number[]) => {
      const graph = new RecipeChainGraph({ ...graphOf(rows), recycling });
      const [path] = await graph.search(['iron'], ['dust'], { maxDepth: 12, allowExtras: true });
      return path!.steps!.map(({ record }) => record);
    };
    expect(await first([3])).toEqual([5, 6, 7, 8, 9]);
    // The macerator does more than recycle, which older downloads can't tell.
    expect(await first([1])).toEqual([0, 2, 3]);
    expect(await first()).toEqual([5, 6, 7, 8, 9]);
  });
  it('recycles an item it made into something that never went in only as a last resort', async () => {
    const rows: Row[] = [
      ['iron', 'rod', 'Extruder'],
      ['rod', 'iron', 'Macerator'],
      ['iron rod', 'wand', 'Assembler'],
      ['wand', 'iron wood', 'Macerator'],
      ['wood resin', 'board'],
    ];
    expect(await routes(rows, 'iron', 'board')).toEqual([[0, 2, 3, 4]]);
    const longer: Row[] = [
      ...rows,
      ['iron', 'nail'],
      ['nail', 'tool'],
      ['tool', 'saw'],
      ['saw', 'plank'],
      ['plank', 'board'],
    ];
    expect((await routes(longer, 'iron', 'board'))[0]).toEqual([5, 6, 7, 8, 9]);
    expect(await routes(rows, 'wand', 'board')).toEqual([[3, 4]]);
  });

  it('gets tin out of a steel cell, or goes on with what fills it, only as a last resort', async () => {
    const fluids = ['f:air', 'f:water', 'f:oil'];
    const rows: Row[] = [
      ['steel', 'cell', 'Extruder'],
      ['tin', 'cell', 'Extruder'],
      ['cell', 'tin', 'Macerator'],
      ['cell', 'universalCell', 'Crafting (Shapeless)'],
      ['universalCell', 'cell', 'Crafting (Shapeless)'],
      ['universalCell', 'tin', 'Fluid Extractor'],
      ['tin', 'wire'],
      ...fluids.flatMap((fluid): Row[] => [
        [`cell ${fluid}`, `${fluid.slice(2)}Cell`],
        [`${fluid.slice(2)}Cell`, `cell ${fluid}`],
      ]),
      ['cell', 'airCell', 'Compressor'],
      ['airCell styrene', 'rubber'],
    ];
    const steps = rows.length;
    const longer: Row[] = [
      ...rows,
      ['steel', 'plate'],
      ['plate', 'gear'],
      ['gear', 'frame'],
      ['frame', 'wire'],
      ['frame', 'rubber'],
    ];
    expect((await routes(rows, 'steel', 'wire'))[0]).toEqual([0, 2, 6]);
    expect((await routes(rows, 'steel', 'rubber'))[0]).toEqual([0, 13, 14]);
    expect((await routes(longer, 'steel', 'wire'))[0]).toEqual([0, 1, 2, 3].map((n) => steps + n));
    expect((await routes(longer, 'steel', 'rubber'))[0]).toEqual(
      [0, 1, 2, 4].map((n) => steps + n),
    );
    expect(await routes(rows, 'steel', 'waterCell')).toEqual([[0, 9]]);
    expect((await routes(rows, 'cell', 'rubber')).length).toBeGreaterThan(0);
  });

  it('shows no other way for a detour through another shape', async () => {
    const rows: Row[] = [
      ['ore acid', 'f:molten', 'Smelter'],
      ['f:molten', 'ingot'],
      ['ingot', 'f:molten'],
      ['ingot', 'plate'],
      ['plate', 'ingot'],
      ['ingot', 'block'],
      ['block', 'ingot'],
      ['block f:water', 'plate', 'Cutting Machine'],
      ['ingot', 'longRod', 'Lathe'],
      ['longRod', 'plate', 'Press'],
    ];
    expect(await routes(rows, 'ore', 'plate')).toEqual([[0, 1, 3]]);
  });

  it('charges for how late a line comes more than for each of its late machines', async () => {
    const machines = ['Mill', 'Cell', 'Press'];
    const rows: Row[] = [
      ['ore', 'milled', machines[0]],
      ['milled', 'froth', machines[1]],
      ['froth', 'metal', machines[2]],
    ];
    const relevance = new ChainRelevance(
      graphOf(rows),
      Object.fromEntries(machines.map((machine) => [`recipeType:gregtech:${machine}`, 4])),
    );
    expect(relevance.lateness([0])).toBe(4);
    expect(relevance.lateness([0, 1, 2])).toBe(8);
  });

  it('grinds what a recipe other than assembling made', async () => {
    const rows: Row[] = [
      ['quartz carbon', 'silicon', 'Blast Furnace'],
      ['silicon', 'dust', 'Macerator'],
    ];
    expect(await routes(rows, 'quartz', 'dust')).toEqual([[0, 1]]);
  });

  it('takes a sure way before a shorter one that rarely works', async () => {
    const ways = (chance: number): Row[] => [
      ['ore', 'stone product', 'Sifter', [1, chance]],
      ['ore', 'solution', 'Mixer'],
      ['solution', 'crystal', 'Autoclave'],
      ['crystal', 'product', 'Furnace'],
    ];
    expect((await routes(ways(0.1), 'ore', 'product'))[0]).toEqual([1, 2, 3]);
    expect((await routes(ways(0.5), 'ore', 'product'))[0]).toEqual([0]);
    expect((await routes(ways(0.1).slice(0, 1), 'ore', 'product'))[0]).toEqual([0]);
  });
  it('does not go on with a tiny pile when there is a way to whole dusts', async () => {
    const rows = (pile: string): Row[] => [
      ['dirt', `sand ${pile}`, 'Centrifuge'],
      [pile, 'dustClay', 'Packager'],
      ['dirt', 'mud', 'Mixer'],
      ['mud', 'ball', 'Extractor'],
      ['ball', 'dustClay', 'Macerator'],
    ];
    const first = async (pile: string) =>
      (await routes(rows(pile), 'dirt', 'dustClay', dictionary('dustClay', pile)))[0];
    expect(await first('dustTinyClay')).toEqual([2, 3, 4]);
    expect(await first('ingotClay')).toEqual([0, 1]);
  });
  it('shows one route for a way and names the other machines in it', async () => {
    const rows: Row[] = [
      ['ore', 'dust', 'Macerator'],
      ['ore', 'dust', 'Forge Hammer'],
      ['ore', 'dust', 'Quantum Force Transformer'],
      ['ore o:craftingToolHardHammer', 'dust', 'Crafting (Shaped)'],
      ['dust f:acid', 'product', 'Large Chemical Reactor'],
      ['dust acidCell', 'product cell', 'Chemical Reactor'],
      ['dust f:base', 'product', 'Chemical Reactor'],
      ['salt', 'f:acid', 'Electrolyzer'],
      ...otherCells,
      ['f:acid cell', 'acidCell', 'Canner'],
      ['acidCell', 'f:acid cell', 'Canner'],
    ];
    const graph = new RecipeChainGraph(graphOf(rows, { 'o:craftingToolHardHammer': 'hammer' }));
    const [path] = await graph.search(['ore'], ['product'], { maxDepth: 12, allowExtras: true });
    const found = [path!.steps, ...(path!.alternatives ?? [])];
    expect(found).toHaveLength(2);
    const [grind, react] = found.find((route) => route[1]!.record !== 6)!;
    expect([grind!.shardId, ...grind!.alsoIn!.map(({ machine }) => machine)].sort()).toEqual([
      'Crafting (Shaped)',
      'Forge Hammer',
      'Macerator',
    ]);
    expect([react!.shardId, ...react!.alsoIn!.map(({ machine }) => machine)].sort()).toEqual([
      'Chemical Reactor',
      'Large Chemical Reactor',
    ]);
  });
  it('swaps a machine that takes a fluid in cells for one that takes it plain', async () => {
    const rows: Row[] = [
      ['ore acidCell', 'glueCell', 'Chemical Reactor'],
      ['ore f:acid', 'f:glue', 'Large Chemical Reactor'],
      ['glueCell salt', 'product cell', 'Chemical Reactor'],
      ['f:glue salt', 'product', 'Large Chemical Reactor'],
      // Other ingredients make it another step.
      ['f:glue sugar', 'product', 'Mixer'],
      ...['acid', 'glue', 'water', 'air'].flatMap((name): Row[] => [
        [`f:${name} cell`, `${name}Cell`, 'Canner'],
        [`${name}Cell`, `f:${name} cell`, 'Canner'],
      ]),
    ];
    const graph = new RecipeChainGraph(graphOf(rows));
    const lookup = graphOf(rows).ids;
    const [path] = await graph.search(['ore'], ['product'], {
      maxDepth: 12,
      allowExtras: true,
      line: {
        steps: [0, 2],
        nodes: ['ore', 'glueCell', 'product'].map((id) => lookup.indexOf(id)),
        cost: 5,
      },
    });
    expect(path!.steps.map(({ record }) => record)).toEqual([0, 2]);
    const large = { machine: 'Large Chemical Reactor', shardId: 'Large Chemical Reactor' };
    expect(path!.steps.map(({ alsoIn }) => alsoIn)).toEqual([
      [{ ...large, record: 1 }],
      // The route has the glue already, only in cells.
      [{ ...large, record: 3, carried: ['f:glue'] }],
    ]);
  });
  it('charges for power only when it comes after the usual stages', async () => {
    const rows: Row[] = [
      ['ore', 'milled', 'Mill'],
      ['milled', 'metal', 'Furnace'],
      ['ore', 'a'],
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'metal'],
    ];
    const graph = graphOf(rows);
    const first = async (...tiers: number[]) => {
      const [path] = await new RecipeChainGraph({ ...graph, tiers }).search(['ore'], ['metal'], {
        maxDepth: 12,
        allowExtras: true,
      });
      return path!.steps.map(({ record }) => record);
    };
    expect(await first(4, 5, 0, 0, 0, 0)).toEqual([0, 1]);
    expect(await first(6, 7, 0, 0, 0, 0)).toEqual([2, 3, 4, 5]);
    const relevance = new ChainRelevance({ ...graph, tiers: [5, 7, 0, 0, 0, 0] }, {});
    expect([0, 1, 2].map((recipe) => relevance.behind(recipe))).toEqual([0, 4, 0]);
  });

  it('puts the variation that comes sooner before a late shortcut', async () => {
    const rows: Row[] = [
      ['ore', 'scrap'],
      ['scrap', 'hot'],
      ['hot rich', 'seed'],
      ['seed poor', 'brittle'],
      ['hot poor', 'brittle'],
      ['brittle', 'metal'],
    ];
    const search = async (late: number) => {
      const graph = new RecipeChainGraph({ ...graphOf(rows), tiers: [0, 0, 0, 0, late, 0] });
      const [path] = await graph.search(['ore'], ['metal'], { maxDepth: 12, allowExtras: true });
      return [path!.steps, ...path!.alternatives!].map((all) => all.map(({ record }) => record));
    };
    const [long, short] = [
      [0, 1, 2, 3, 5],
      [0, 1, 4, 5],
    ];
    expect((await search(0))[0]).toEqual(short);
    const late = await search(6);
    expect(late[0]).toEqual(long);
    expect(late).toContainEqual(short);
  });

  it('shows a later machine for what itself comes late', async () => {
    const search = async (compressor: string) => {
      const graph = new RecipeChainGraph(
        graphOf([
          ['dust', 'catalyst', compressor],
          ['catalyst frame', 'infinity', 'Autoclave'],
          ['catalyst f:excited', 'f:infinity', 'DTPF'],
          ['f:infinity', 'infinity', 'Fluid Solidifier'],
          ['infinity', 'f:infinity', 'Fluid Extractor'],
        ]),
      );
      const [path] = await graph.search(['dust'], ['infinity'], {
        maxDepth: 12,
        allowExtras: true,
      });
      return path!.methods!.map(({ machine }) => machine?.split(':').at(-1));
    };
    expect(await search('Neutronium Compressor')).toEqual(['Autoclave', 'DTPF']);
    // Who can make it early needs no plasma forge for it.
    expect(await search('Compressor')).toEqual(['Autoclave']);
  });

  it('puts the route first that was asked for, even one that it would not find', async () => {
    const rows: Row[] = [
      ['ore', 'dust', 'Macerator'],
      ['dust f:acid', 'solution', 'Chemical Reactor'],
      ['solution', 'metal', 'Electrolyzer'],
      ['ore', 'metal', 'Quantum Force Transformer'],
      ['ore', 'a', 'Mixer'],
      ...[...'abcdefgh'].map((from, index): Row => [from, 'bcdefghi'[index]!, 'Mixer']),
      ['i rare', 'metal', 'Autoclave'],
    ];
    const data = graphOf(rows);
    const node = (id: string) => data.ids.indexOf(id);
    const search = async (steps?: number[], nodes = '') => {
      const [path] = await new RecipeChainGraph(data).search(['ore'], ['metal'], {
        maxDepth: 12,
        allowExtras: true,
        line: steps && { steps, nodes: nodes.split(' ').map(node), cost: 20 },
      });
      const routes = [path!.steps, ...path!.alternatives!].map((all) =>
        all.map(({ record }) => record),
      );
      // Every method keeps its own routes.
      expect(path!.methods![0]!.routes[0]).toBe(0);
      return routes;
    };
    expect((await search())[0]).toEqual([0, 1, 2]);
    const direct = await search([3], 'ore metal');
    expect(direct[0]).toEqual([3]);
    expect(direct).toContainEqual([0, 1, 2]);
    const long = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
    expect(await search()).not.toContainEqual(long);
    expect((await search(long, 'ore a b c d e f g h i metal'))[0]).toEqual(long);
  });

  it('names each method by what it goes through or starts with, and by its machine', async () => {
    const rows: Row[] = [
      ['ore', 'dust', 'Macerator'],
      ['dust f:acid', 'solution', 'Chemical Reactor'],
      ['solution', 'metal', 'Electrolyzer'],
      ['ore', 'metal', 'Quantum Force Transformer'],
    ];
    const graph = new RecipeChainGraph(graphOf(rows));
    const [path] = await graph.search(['ore'], ['metal'], {
      maxDepth: 12,
      allowExtras: true,
      routeLimit: 50,
    });
    expect(path!.methods).toEqual([
      { through: 'solution', machine: 'recipeType:gregtech:Electrolyzer', routes: [0] },
      {
        through: 'ore',
        machine: 'recipeType:gregtech:Quantum%20Force%20Transformer',
        routes: [1],
      },
    ]);
  });
  it('points out the step that makes the metal, whatever shape it is wanted in', async () => {
    const start: Row[] = [
      ['ore', 'dust', 'Macerator'],
      ['dust f:acid', 'solution', 'Chemical Reactor'],
    ];
    const key = async (rows: Row[], target: string) => {
      const graph = new RecipeChainGraph(graphOf(rows));
      const options = { maxDepth: 12, allowExtras: true };
      const [path] = await graph.search(['ore'], [target], options);
      return path!.steps.findIndex((step) => step.key);
    };
    const shapes: Row[] = [
      ['ingot', 'plate', 'Bending Machine'],
      ['plate', 'ingot', 'Arc Furnace'],
    ];
    const usual: Row = ['solution', 'ingot', 'Electrolyzer'];
    expect(await key([...start, usual, ...shapes], 'plate')).toBe(2);
    expect(await key([...start, usual, ...shapes], 'ingot')).toBe(2);
    // What is ground or put together isn't turned into something else, and two steps need no hint.
    expect(await key([...start, ['solution', 'grit', 'Macerator']], 'grit')).toBe(-1);
    expect(await key([...start, ['solution', 'hull', 'Assembler']], 'hull')).toBe(-1);
    expect(await key([['ore', 'ingot', 'Electrolyzer'], ...shapes], 'plate')).toBe(-1);
  });
  it('sees that an ore already has its metal', async () => {
    const [raw, crushed, dust, ingot] = ['rawOreIron', 'crushedIron', 'dustIron', 'ingotIron'];
    const key = async (from: string) => {
      const rows: Row[] = [
        [raw, crushed, 'Macerator'],
        ['lead', 'crushedLead', 'Macerator'],
        ['crushedLead', dust, 'Centrifuge'],
        [crushed, dust, 'Centrifuge'],
        [dust, ingot, 'Blast Furnace'],
        [ingot, 'plate', 'Bending Machine'],
      ];
      const names = dictionary(raw, crushed, 'crushedLead', dust, ingot);
      const [path] = await new RecipeChainGraph(graphOf(rows, names)).search([from], [ingot], {
        maxDepth: 12,
        allowExtras: true,
      });
      return [path!.steps.length, path!.steps.findIndex((step) => step.key)];
    };
    expect(await key(raw)).toEqual([3, -1]);
    expect(await key('lead')).toEqual([3, 1]);
  });

  it('leaves out ways through sand or water while another one needs the start', async () => {
    const sand = 'i:minecraft:sand:0';
    const through: Row[] = [
      ['dirt', sand],
      [sand, 'bauxite'],
      ['bauxite', 'metal'],
    ];
    const clay: Row[] = [
      ['dirt', 'mud'],
      ['mud', 'clay'],
      ['clay', 'alumina'],
      ['alumina', 'metal'],
    ];
    expect(await routes([...through, ...clay], 'dirt', 'metal')).toEqual([[3, 4, 5, 6]]);
    expect(await routes(through, 'dirt', 'metal')).toEqual([[0, 1, 2]]);
    expect((await routes([...through, ...clay], sand, 'metal'))[0]).toEqual([1, 2]);
  });
  it('takes the stone around an ore for as common as the ground', async () => {
    const stone = 'i:minecraft:stone:0';
    const rows: Row[] = [
      ['ore', 'crushed stoneDust', 'Macerator'],
      [stone, 'stoneDust', 'Macerator'],
      ['stoneDust', 'metal'],
      ['crushed', 'dust'],
      ['dust', 'oxide'],
      ['oxide', 'metal'],
    ];
    expect(await routes(rows, 'ore', 'metal')).toEqual([[0, 3, 4, 5]]);
    expect((await routes(rows, stone, 'metal'))[0]).toEqual([1, 2]);
  });
  it('leaves out other methods sooner than variations until more are asked for', async () => {
    const rows: Row[] = [
      ['coal', 'coalDust'],
      ['coalDust', 'carbon'],
      ['coal', 'ashes'],
      ['ashes', 'soda'],
      ['soda', 'mix'],
      ['mix', 'paste'],
      ['paste', 'slurry'],
      ['slurry', 'carbon'],
    ];
    const graph = new RecipeChainGraph(graphOf(rows));
    const names = async (routeLimit: number) => {
      const options = { maxDepth: 12, allowExtras: true, routeLimit };
      const [path] = await graph.search(['coal'], ['carbon'], options);
      return path!.methods!.map(({ through }) => through);
    };
    expect(await names(10)).toEqual(['coalDust']);
    expect(await names(25)).toHaveLength(2);
  });
  it('holds no part that a method shares with the first one against it', async () => {
    const rows: Row[] = [
      ['i:ore', 'i:crushed', 'Mill'],
      ['i:crushed', 'i:washed', 'Mill'],
      ['i:washed', 'i:pure', 'Mill'],
      ['i:pure', 'i:out', 'Mill'],
      ['i:washed', 'i:dust', 'Mill'],
      ['i:dust', 'i:slag', 'Mill'],
      ['i:slag', 'i:ash', 'Mill'],
      ['i:ash', 'i:out', 'Mill'],
    ];
    expect(await routes(rows, 'i:ore', 'i:out')).toHaveLength(2);
  });

  it('leaves out ways that are far worse than the first until more are asked for', async () => {
    const rows: Row[] = [
      ['ore', 'product'],
      ...Array.from({ length: 9 }, (_, index): Row => [`${index || 'ore'}`, `${index + 1}`]),
      ['9', 'product'],
    ];
    expect(await routes(rows, 'ore', 'product')).toEqual([[0]]);
    const graph = new RecipeChainGraph(graphOf(rows));
    const [path] = await graph.search(['ore'], ['product'], {
      maxDepth: 12,
      allowExtras: true,
      routeLimit: 25,
    });
    expect(path!.alternatives).toHaveLength(1);
  });
  it('takes a cell of something common for as common as what is in it', async () => {
    const rows: Row[] = [
      ...uses('f:acid'),
      ['f:acid cell', 'acidCell', 'Canner'],
      ['acidCell', 'f:acid cell', 'Canner'],
      ['ore', 'residue acidCell'],
      ['acidCell oxide', 'metal'],
      ['residue', 'sludge'],
      ['sludge', 'leach'],
      ['leach', 'oxide'],
      ['oxide f:acid', 'metal'],
      ...otherCells,
    ];
    const [first] = await routes(rows, 'ore', 'metal');
    expect(first).toHaveLength(5);
  });
  it('shows a long way before one step in a machine of the endgame', async () => {
    const found = await routes(
      [
        ['ore', 'metal', 'Quantum Force Transformer'],
        ...Array.from({ length: 7 }, (_, index): Row => [`${index || 'ore'}`, `${index + 1}`]),
        ['7', 'metal'],
      ],
      'ore',
      'metal',
    );
    expect(found.map((route) => route.length)).toEqual([8]);
  });
  it('takes more of an ingredient for made, but not the same amount given back', async () => {
    const rows: Row[] = [
      ['ore', 'trioxide'],
      ['trioxide europium', 'monoxide'],
      ['monoxide', 'europium'],
      ['europium', 'europiumPlate'],
    ];
    expect(await routes(rows, 'ore', 'europium')).toEqual([]);
    const gains: Array<[string, number, number]> = [['europium', 1, 2]];
    expect(await routes(rows, 'ore', 'europium', {}, gains)).toEqual([[0, 1, 2]]);
    expect(await routes(rows, 'ore', 'europiumPlate', {}, gains)).toEqual([[0, 1, 2, 3]]);
    expect(await routes([['culture milk', 'culture']], 'milk', 'culture')).toEqual([]);
    expect(
      await routes([['culture milk', 'culture']], 'milk', 'culture', {}, [['culture', 0, 0]]),
    ).toEqual([[0]]);
  });
  it('makes the main ingredient of a line before it asks for it', async () => {
    const rows: Row[] = [
      ...uses('additive', 40),
      ['ore', 'additive'],
      ['ore', 'mud'],
      ['mud', 'filtrate'],
      ['filtrate', 'cake'],
      ['cake', 'hydroxide'],
      ['hydroxide', 'concentrate'],
      ['additive concentrate', 'mixture'],
      ['mixture', 'product'],
    ];
    const found = await routes(rows, 'ore', 'product');
    expect(found[0]!.map((record) => record - 40)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(found.some((route) => route.includes(40))).toBe(true);
  });
  it('shows a line of purpose-made materials next to shorter ways', async () => {
    const line = ['ore', 'mud', 'filtrate', 'cake', 'hydroxide', 'chloride', 'metal'];
    const rows: Row[] = [
      ['ore', 'plasma', 'Fusion Reactor'],
      ['plasma', 'metal', 'Press'],
      ...line.slice(1).map((made, index): Row => [`${line[index]!} reagent${index}`, made]),
    ];
    const found = await routes(rows, 'ore', 'metal');
    expect(found.slice(0, 2).map((route) => route.length)).toEqual([2, 6]);
  });
  it('counts a step that many machines do as one use of what goes in', async () => {
    const line = ['ore', 'mud', 'filtrate', 'cake', 'hydroxide', 'chloride', 'metal'];
    const short: Row[] = [
      ['ore', 'plasma', 'Fusion Reactor'],
      ['plasma', 'metal', 'Press'],
    ];
    const steps = (machine: string) =>
      line.slice(1).map((made, index): Row => [`${line[index]!} reagent${index}`, made, machine]);
    // The same step in many machines is one use.
    const many = Array.from({ length: 9 }, (_, index) => `Mixer ${index}`);
    const lengths = async (rows: Row[]) =>
      (await routes(rows, 'ore', 'metal')).slice(0, 2).map((route) => route.length);
    expect(await lengths([...short, ...many.flatMap(steps)])).toEqual([2, 6]);
  });
  it('finds the line of an ore from its raw form on', async () => {
    const line = ['crushedIron', 'mud', 'filtrate', 'cake', 'hydroxide', 'chloride', 'metal'];
    const rows: Row[] = [
      ['rawOreIron', 'crushedIron', 'Macerator'],
      ...Array.from({ length: 9 }, (_, index): Row => ['crushedIron', `other${index}`]),
      ['crushedIron', 'plasma', 'Fusion Reactor'],
      ['plasma', 'metal', 'Press'],
      ...line.slice(1).map((made, index): Row => [`${line[index]!} reagent${index}`, made]),
    ];
    const names = dictionary('rawOreIron', 'crushedIron');
    const found = await routes(rows, 'rawOreIron', 'metal', names);
    expect(found.slice(0, 2).map((route) => route.length)).toEqual([3, 7]);
  });
  it('shows another way before a third variant of the same one', async () => {
    const found = await routes(
      [
        ...['A', 'B', 'C', 'D', 'E'].map((machine): Row => ['ore', 'dust', machine]),
        ['dust', 'product', 'Furnace'],
        ['ore', 'solution', 'Mixer'],
        ['solution', 'crystal', 'Autoclave'],
        ['crystal', 'gem', 'Laser'],
        ['gem', 'plate', 'Cutter'],
        ['plate', 'foil', 'Bender'],
        ['foil', 'product', 'Furnace'],
      ],
      'ore',
      'product',
    );
    expect(found.findIndex((route) => route.includes(6))).toBeLessThan(3);
  });
  it('ends with aspects but does not go on with them', async () => {
    const rows: Row[] = [
      ['plutonium', 'ordo', 'x'],
      ['ordo iron', 'steel', 'Crucible'],
    ];
    const graph = graphOf(rows);
    graph.machines[0] = 'recipeType:thaumcraft:Item%20aspects';
    const solver = new RecipeChainGraph(graph);
    const [ordo, steel] = await solver.search(['plutonium'], ['ordo', 'steel'], {
      maxDepth: 12,
      allowExtras: true,
    });
    expect(ordo!.status).toBe('found');
    expect(steel!.status).toBe('not-found');
    const [fromAspect] = await solver.search(['ordo'], ['steel'], {
      maxDepth: 12,
      allowExtras: true,
    });
    expect(fromAspect!.status).toBe('found');
  });

  it('uses everything that the player starts with', async () => {
    const [first] = await routes(
      [
        ['calcite', 'calcium'],
        ['fertilizer calcium', 'enriched'],
      ],
      'fertilizer calcite',
      'enriched',
    );
    expect(first).toEqual([0, 1]);
  });

  it('shows another way before the same one in other machines', async () => {
    const found = await routes(
      [
        ['ore', 'dust', 'Macerator'],
        ['dust', 'product', 'Furnace'],
        ['dust', 'product', 'Arc Furnace'],
        ['ore acid', 'solution', 'Chemical Reactor'],
        ['solution', 'product', 'Distillery'],
      ],
      'ore',
      'product',
    );
    expect(found.slice(0, 2)).toEqual([
      [0, 1],
      [3, 4],
    ]);
  });
});

describe('machine stages', () => {
  const stagesOf = (rows: Row[], tiers: number[], crafters: Record<string, string>) => {
    const graph = graphOf(rows);
    return machineStages({
      graph,
      tiers,
      crafters: new Map(
        Object.entries(crafters).map(([machine, item]) => [
          `recipeType:gregtech:${machine}`,
          [graph.ids.indexOf(item)],
        ]),
      ),
      name: (node) => graph.ids[node]!.replace('old:', ''),
    });
  };
  it('puts a machine at the stage of what it is built from', () => {
    expect(
      stagesOf(
        [
          ['ore', 'alloy', 'Furnace'],
          ['alloy', 'reactor', 'Press'],
          ['ore', 'product', 'Reactor'],
          ['product', 'collider', 'Press'],
          ['ore', 'matter', 'Collider'],
        ],
        [4, 0, 0, 6, 0],
        { Reactor: 'reactor', Collider: 'collider' },
      ),
    ).toEqual({ 'recipeType:gregtech:Collider': 6, 'recipeType:gregtech:Reactor': 4 });
  });
  it('does not take an old block that turns into the machine for a way to get it', () => {
    expect(
      stagesOf(
        [
          ['old:reactor', 'reactor', 'Press'],
          ['ore', 'reactor', 'Furnace'],
          ['ore', 'product', 'Reactor'],
        ],
        [0, 5, 0],
        { Reactor: 'reactor' },
      ),
    ).toEqual({ 'recipeType:gregtech:Reactor': 5 });
  });
});

describe('which of some routes comes first', () => {
  it('is the easiest, unless it needs a far later machine than another one', async () => {
    const length = 17;
    const rows: Row[] = [
      ['shard', 'acid', 'Quantum Force Transformer'],
      ['shard', '0'],
      ...Array.from({ length }, (_, index): Row => [`${index}`, `${index + 1}`]),
      [`${length}`, 'acid'],
    ];
    const search = async (own: Row[]) => {
      const graph = new RecipeChainGraph(graphOf(own));
      const [path] = await graph.search(['shard'], ['acid'], { maxDepth: 24, allowExtras: true });
      const found = [path!.steps, ...(path!.alternatives ?? [])];
      return path!.methods!.map(({ machine, routes: [first] }) => [
        machine!.replace(/.*:/, ''),
        first,
        found[first!]!.length,
      ]);
    };
    // It is also the one that opens.
    expect(await search(rows)).toEqual([
      ['Press', 0, length + 2],
      ['Quantum%20Force%20Transformer', 1, 1],
    ]);
    const early = rows.map(([from, to]): Row => [from, to]);
    expect(await search(early)).toEqual([['Press', 0, 1]]);
  });
});
