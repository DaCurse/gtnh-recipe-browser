import type { PackedSpecialRecord } from '../dataset/datasetSchema';

export interface SourcePage {
  viewType: string;
  id: string;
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
  /** The meteors that bring what a planet has too, by what they take. */
  falls?: Array<{ focus: string; page: SourcePage }>;
  /** Whether it comes from asteroids, if no place has it. */
  asteroid?: true;
  /** Whether mobs drop it. */
  drop?: true;
  /** NEI's pages about finding it, the nearest first. Those of meteors go with `meteors`. */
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
  );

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
 * What the world gives, from NEI's pages about ore veins, small ores and underground fluids. Many
 * ores exist only as items: no vein has them, so no route can start with them.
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
  return [
    ...BASICS.map((id) => ({ id, stage: 0, places: [] })),
    ...[...COLLECTED].map(([id, { place }]) => ({ id, stage: stageAt(place), places: [place] })),
    ...DROPS.map((id) => ({ id, stage: MOB_FARM, places: [], drop: true as const })),
    ...[...found]
      .filter(([id]) => !BASICS.includes(id))
      .map(([id, all]) => {
        const places = [...all].sort((one, other) => stageAt(one) - stageAt(other));
        const takes = fallen.get(id) ?? fallen.get(id.replace('.01:', '.03:'));
        return {
          id,
          places,
          // A vein beats a small ore, and both come before what is farther away.
          pages: (pages.get(id) ?? [])
            .sort((one, other) => one.stage - other.stage)
            .map(({ viewType, id }) => ({ viewType, id })),
          stage: places.length ? stageAt(places[0]!) : 9,
          ...(small.has(id) && { small: true as const }),
          ...(takes && { falls: takes.map(({ focus, page }) => ({ focus, page })) }),
        };
      }),
    ...[...fallen]
      .filter(([raw]) => !found.has(raw) && !found.has(raw.replace('.03:', '.01:')))
      .map(([id, takes]) => {
        takes.sort((one, other) => other.amount - one.amount);
        return {
          id,
          stage: METEOR,
          places: [],
          meteors: takes.map(({ focus }) => focus),
          pages: takes.map(({ page }) => page),
        };
      }),
  ];
}
