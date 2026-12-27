import { describe, expect, it } from 'vitest';
import { materialFamilies } from '../src/lib/finder/chainRelevance';
import { RecipeChainGraph, type ChainGraph } from '../src/lib/finder/recipeChain';
import { machineStages } from '../tools/build-machine-stages';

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

async function routes(rows: Row[], from: string, to: string, groups?: Record<string, string>) {
  const graph = new RecipeChainGraph(graphOf(rows, groups));
  const [path] = await graph.search(from.split(' '), [to], { maxDepth: 12, allowExtras: true });
  if (path!.status !== 'found') return [];
  return [path!.steps, ...(path!.alternatives ?? [])].map((steps) =>
    steps.map(({ record }) => record),
  );
}

/** Recipes that make something common, as water or oxygen is in the game. */
const uses = (item: string, count = 300) =>
  Array.from({ length: count }, (_, index): Row => [`${item} other${index}`, `thing${index}`]);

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
    ]);
    const family = materialFamilies(graph);
    const of = (id: string) => family[graph.ids.indexOf(id)];
    expect(of('dust')).toBe(of('ingot'));
    expect(of('rod')).toBe(of('ingot'));
    expect(of('steel')).not.toBe(of('ingot'));
    expect(of('waterCell')).toBe(of('f:water'));
    expect(of('cell')).not.toBe(of('f:water'));
    expect(of('f:hydrogen')).not.toBe(of('f:water'));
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
    ];
    // Not the borrowed cell either, which would go on as [0, 4, 5, 7].
    expect(await routes(rows, 'f:gas', 'f:helium')).toEqual([[0, 1]]);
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

  it('shows other forms of a material before a detour through something made from it', async () => {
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
    const found = await routes(rows, 'f:iron', 'dust');
    expect(found.slice(0, 2)).toEqual([
      [0, 2],
      [1, 3],
    ]);
    expect(found).toContainEqual([0, 8, 9]);
  });

  it('does not recycle an item it made into something that never went in', async () => {
    const rows: Row[] = [
      ['iron', 'rod', 'Extruder'],
      ['rod', 'iron', 'Macerator'],
      ['iron rod', 'wand', 'Assembler'],
      ['wand', 'iron wood', 'Macerator'],
      ['wood resin', 'board'],
    ];
    expect(await routes(rows, 'iron', 'board')).toEqual([]);
    expect(await routes(rows, 'wand', 'board')).toEqual([[3, 4]]);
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
    const [clay, tiny] = ['i:gregtech:gt.metaitem.01:2805', 'i:gregtech:gt.metaitem.01:805'];
    const rows = (pile: string): Row[] => [
      ['dirt', `sand ${pile}`, 'Centrifuge'],
      [pile, clay, 'Packager'],
      ['dirt', 'mud', 'Mixer'],
      ['mud', 'ball', 'Extractor'],
      ['ball', clay, 'Macerator'],
    ];
    expect((await routes(rows(tiny), 'dirt', clay))[0]).toEqual([2, 3, 4]);
    // An ingot whose number only starts like that of a pile.
    expect((await routes(rows('i:gregtech:gt.metaitem.01:11805'), 'dirt', clay))[0]).toEqual([
      0, 1,
    ]);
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
