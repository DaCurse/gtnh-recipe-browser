import type { PackedSpecialRecord } from '../dataset/datasetSchema';

export interface SourcePage {
  viewType: string;
  id: string;
}

/** A machine that gathers a fluid from other planets. */
interface Collector {
  machine: string;
  stage: number;
  pages: SourcePage[];
}

/** Something that a player gathers in the world rather than makes. */
export interface ChainSource {
  id: string;
  /** When its nearest place is within reach, as a voltage tier. */
  stage: number;
  /** The dimensions that it is found in, the nearest first. */
  places: string[];
  /** Whether it is only there as small ores. */
  small?: true;
  /** What the meteors take that it comes with, the one with the most of it first. Not all are ores. */
  meteors?: string[];
  /** Whether it comes from asteroids, if no place has it. */
  asteroid?: true;
  /** Whether mobs drop it. */
  drop?: true;
  /** Whether bees make it. */
  bees?: true;
  /** The machines that gather it from afar, the first one a player gets first. */
  collectors?: Collector[];
  /**
   * NEI's pages about finding it: the nearest place first, then one for each of `meteors`, then
   * those of the collectors.
   */
  pages?: SourcePage[];
}

/** The rocket that each planet asks for, by the ending of its NEI item. */
const ROCKETS = [
  ['Mo'],
  ['De', 'Ma', 'Ph'],
  ['As', 'Ca', 'Ce', 'Eu', 'Ga', 'Rb'],
  ['Io', 'Me', 'Ve'],
  ['En', 'Mi', 'Ob', 'Ti', 'Ra'],
  ['Pr', 'Tr'],
  ['Ha', 'KB', 'MM', 'Pl'],
  ['CB', 'BC', 'BE', 'BF', 'TE', 'VB'],
  ['An', 'Ho', 'Mh', 'MB', 'Np', 'Se', 'DD'],
];
const STAGES = new Map<string, number>([
  ['Ow', 0],
  ['Ne', 1],
  ['TF', 1],
  ['ED', 3],
  ['EA', 4],
  ['Eg', 6],
  ...ROCKETS.flatMap((places, rocket) =>
    places.map((place): [string, number] => [place, rocket + 3]),
  ),
]);
const PLACE = /^i:gtneioreplugin:blockDimensionDisplay_(\w+):0$/;
const stageAt = (place: string) => STAGES.get(PLACE.exec(place)?.[1] ?? '') ?? 9;

/** Mobs only drop enough for a factory once a machine farms them. */
const MOB_FARM = 4;
const DROPS = [
  'egg',
  'feather',
  'leather',
  'bone',
  'string',
  'rotten_flesh',
  'gunpowder',
  'spider_eye',
  'ender_pearl',
  'blaze_rod',
  'slime_ball',
  'ghast_tear',
  'wool',
].map((name) => `i:minecraft:${name}:0`);

/** What gathers fluids from afar, by the category of its NEI pages. */
const COLLECTORS: Record<string, { machine: string; stage?: number }> = {
  // It draws the power that its page says.
  'nei-gtnhintergalactic.nei.GasSiphonRecipeHandler': {
    machine: 'i:gregtech:gt.blockmachines:15559',
  },
  'nei-gtnhintergalactic.nei.SpacePumpModuleRecipeHandler': {
    machine: 'i:gregtech:gt.blockmachines:14010',
    // The space elevator is built that late.
    stage: 9,
  },
};
/** The voltage tier that a page asks for, such as `16,384 (LuV)`. */
function powerStage({ texts = [] }: { texts?: Array<{ text: string }> }): number {
  const power = texts.map(({ text }) => /^([\d,]+) \(/.exec(text)?.[1]).find(Boolean);
  return power ? Math.max(0, Math.ceil(Math.log2(Number(power.replaceAll(',', '')) / 8) / 2)) : 0;
}

/** Bees are bred long before most of what they make is of use. What takes it tells when. */
const BEES = 4;
const BEE_PRODUCE = 'nei-net.bdew.neiaddons.forestry.bees.BeeProduceHandler';

/** Each meteor takes an awakened crystal, a lot of LP and an item that is often a late machine. */
export const METEOR = 6;

/** What whole landscapes are made of. Nobody needs anything else to get more of it. */
export const TERRAIN = [
  'f:minecraft:water',
  'f:minecraft:lava',
  'f:gregtech:air',
  ...['dirt', 'sand', 'gravel', 'cobblestone', 'stone', 'netherrack', 'soul_sand', 'end_stone'].map(
    (name) => `i:minecraft:${name}:0`,
  ),
];

/**
 * The air of these places. No recipe makes it, as only the hatch's code knows of it. The recipes
 * that empty a cell of it say nothing about where it came from.
 */
export const COLLECTED: ReadonlyMap<string, { machine: string; place: string }> = new Map(
  [
    ['netherair', 'Ne'],
    ['toxicair', 'Eg'],
  ].map(([air, place]) => [
    `f:gregtech:${air}`,
    {
      machine: 'i:gregtech:gt.blockmachines:861',
      place: `i:gtneioreplugin:blockDimensionDisplay_${place}:0`,
    },
  ]),
);

/** What there is everywhere, or grows. */
const BASICS = [
  ...TERRAIN,
  'i:IC2:itemHarz:0',
  ...[
    'clay_ball',
    'log',
    'cactus',
    'reeds',
    'wheat',
    'potato',
    'carrot',
    'pumpkin',
    'melon',
    'nether_wart',
    'red_mushroom',
    'brown_mushroom',
  ].map((name) => `i:minecraft:${name}:0`),
];

/** The raw ore among the forms of a material, and the crushed one that small ores drop. */
const RAW =
  /^i:(gregtech:gt\.metaitem\.03:5\d{3}|bartworks:gt\.bwMetaGeneratedrawOre:\d+|miscutils:oreRaw\w+:0)$/;
const CRUSHED = /^i:(gregtech:gt\.metaitem\.01:5\d{3}|bartworks:gt\.bwMetaGeneratedcrushed:\d+)$/;

export const isSourcePage = (logicalId: string) =>
  /^special-(gt-ore-vein|gt-small-ore|meteor-ritual|nei-gtneioreplugin\..*UndergroundFluid)-/.test(
    logicalId,
  ) ||
  [BEE_PRODUCE, ...Object.keys(COLLECTORS)].some((id) => logicalId.startsWith(`special-${id}-`));

interface OrePayload {
  dimensionGoodsIds?: Record<string, string>;
  layers?: Array<{ oreGoodsId?: string; goodsIds?: string[] }>;
  goodsIds?: string[];
  /** A meteor's. */
  focusGoodsId?: string;
  ores?: Array<{ goodsId: string; estimatedAmount: number }>;
}

/** The raw form of an ore block, and the crushed one that small ores drop. */
export function dugForms(block: string): string[] {
  const meta = /^i:gregtech:gt\.blockores\d*:(\d+)$/.exec(block)?.[1];
  if (!meta) return [];
  const form = 5000 + (Number(meta) % 1000);
  return [`i:gregtech:gt.metaitem.03:${form}`, `i:gregtech:gt.metaitem.01:${form}`];
}

/**
 * What the world gives, from NEI's pages about ore veins, small ores, fluids and bees. Many ores
 * exist only as items: no vein has them, so no route can start with them.
 */
export function chainSources(records: readonly PackedSpecialRecord[]): ChainSource[] {
  const found = new Map<string, Set<string>>();
  const pages = new Map<string, Array<SourcePage & { stage: number }>>();
  const add = (id: string | undefined, places: readonly string[], page?: SourcePage) => {
    if (!id) return;
    if (page) {
      const own = pages.get(id) ?? [];
      own.push({ ...page, stage: Math.min(9, ...places.map(stageAt)) });
      pages.set(id, own);
    }
    const all = found.get(id) ?? new Set();
    for (const place of places) all.add(place);
    found.set(id, all);
  };
  const crushed: Array<
    [raw: string | undefined, id: string | undefined, places: string[], page: SourcePage]
  > = [];
  const fallen = new Map<string, Array<{ focus: string; amount: number; page: SourcePage }>>();
  const collected = new Map<string, Collector[]>();
  const hives = new Map<string, SourcePage[]>();
  for (const { id: record, category, payload, productionGoodsIds, usageGoodsIds } of records) {
    const page = { viewType: category, id: record };
    const ore = (payload ?? {}) as OrePayload;
    const places = Object.values(ore.dimensionGoodsIds ?? {});
    if (category === 'gt-ore-vein')
      for (const { goodsIds = [], oreGoodsId } of ore.layers ?? [])
        add(goodsIds.find((id) => RAW.test(id)) ?? oreGoodsId, places, page);
    else if (category === 'gt-small-ore') {
      const forms = ore.goodsIds ?? [];
      crushed.push([
        forms.find((id) => RAW.test(id)),
        forms.find((id) => CRUSHED.test(id)),
        places,
        page,
      ]);
    } else if (category === 'meteor-ritual')
      for (const { goodsId, estimatedAmount } of ore.ores ?? []) {
        const raw = dugForms(goodsId)[0] ?? goodsId;
        if (!ore.focusGoodsId) continue;
        const takes = fallen.get(raw) ?? [];
        takes.push({ focus: ore.focusGoodsId, amount: estimatedAmount, page });
        fallen.set(raw, takes);
      }
    else if (category === BEE_PRODUCE)
      for (const id of productionGoodsIds ?? []) hives.set(id, [...(hives.get(id) ?? []), page]);
    else if (COLLECTORS[category])
      for (const id of productionGoodsIds ?? []) {
        const { machine, stage = powerStage(payload ?? {}) } = COLLECTORS[category];
        const all = collected.get(id) ?? [];
        const own = all.find((one) => one.machine === machine);
        if (!own) all.push({ machine, stage, pages: [page] });
        else if (stage >= own.stage) own.pages.push(page);
        else Object.assign(own, { stage, pages: [page, ...own.pages] });
        collected.set(id, all);
      }
    else
      for (const id of productionGoodsIds ?? [])
        add(
          id,
          (usageGoodsIds ?? []).filter((place) => PLACE.test(place)),
          page,
        );
  }
  // Of an ore that also comes in veins, the raw form stands for both.
  const small = new Set<string>();
  for (const [raw, id, places, page] of crushed) {
    const vein = raw && found.has(raw);
    if (id && !vein) small.add(id);
    add(vein ? raw : id, places, page);
  }
  // Whatever only meteors bring. Those bring what a planet has too, as raw ore or crushed.
  for (const [raw, takes] of fallen) {
    takes.sort((one, other) => other.amount - one.amount);
    if (!found.has(raw) && !found.has(raw.replace('.03:', '.01:'))) add(raw, []);
  }
  for (const all of collected.values()) all.sort((one, other) => one.stage - other.stage);
  const known = new Set([...BASICS, ...DROPS, ...found.keys(), ...COLLECTED.keys()]);
  return [
    ...BASICS.map((id) => ({ id, stage: 0, places: [] })),
    ...[...COLLECTED].map(([id, { place }]) => ({ id, stage: stageAt(place), places: [place] })),
    ...DROPS.map((id) => ({ id, stage: MOB_FARM, places: [], drop: true as const })),
    ...[...found]
      .filter(([id]) => !BASICS.includes(id))
      .map(([id, all]) => {
        const places = [...all].sort((one, other) => stageAt(one) - stageAt(other));
        const takes = fallen.get(id) ?? fallen.get(id.replace('.01:', '.03:')) ?? [];
        const collectors = collected.get(id);
        const own = [...(pages.get(id) ?? [])].sort((one, other) => one.stage - other.stage);
        return {
          id,
          places,
          // A vein beats a small ore, and both come before what is farther away.
          pages: [
            ...[...own, ...takes.map(({ page }) => page)].map(({ viewType, id }) => ({
              viewType,
              id,
            })),
            ...(collectors ?? []).flatMap(({ pages }) => pages),
          ],
          stage: places.length ? stageAt(places[0]!) : takes.length ? METEOR : 9,
          ...(collectors && { collectors }),
          ...(small.has(id) && { small: true as const }),
          ...(takes.length && { meteors: takes.map(({ focus }) => focus) }),
        };
      }),
    ...[...collected]
      .filter(([id]) => !known.has(id))
      .map(([id, collectors]) => ({
        id,
        stage: collectors[0]!.stage,
        places: [],
        collectors,
        pages: collectors.flatMap(({ pages }) => pages),
      })),
    ...[...hives]
      .filter(([id]) => !known.has(id) && !collected.has(id))
      .map(([id, pages]) => ({ id, stage: BEES, places: [], bees: true as const, pages })),
  ];
}
