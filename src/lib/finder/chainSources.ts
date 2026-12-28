import type { PackedSpecialRecord } from '../dataset/datasetSchema';

/** Something that a player gathers in the world rather than makes. */
export interface ChainSource {
  id: string;
  /** When its nearest place is within reach, as a voltage tier. */
  stage: number;
  /** The dimensions that it is found in, the nearest first. */
  places: string[];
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

/** What there is everywhere, or grows. */
const BASICS = [
  'f:minecraft:water',
  'f:minecraft:lava',
  'f:gregtech:air',
  'i:IC2:itemHarz:0',
  ...[
    'dirt',
    'sand',
    'gravel',
    'clay_ball',
    'cobblestone',
    'stone',
    'netherrack',
    'soul_sand',
    'end_stone',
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
  /^special-(gt-ore-vein|gt-small-ore|nei-gtneioreplugin\..*UndergroundFluid)-/.test(logicalId);

interface OrePayload {
  dimensionGoodsIds?: Record<string, string>;
  layers?: Array<{ oreGoodsId?: string; goodsIds?: string[] }>;
  goodsIds?: string[];
}

/**
 * What the world gives, from NEI's pages about ore veins, small ores and underground fluids. Many
 * ores exist only as items: no vein has them, so no route can start with them.
 */
export function chainSources(records: readonly PackedSpecialRecord[]): ChainSource[] {
  const found = new Map<string, Set<string>>();
  const add = (id: string | undefined, places: readonly string[]) => {
    if (!id) return;
    const all = found.get(id) ?? new Set();
    for (const place of places) all.add(place);
    found.set(id, all);
  };
  const crushed: Array<[raw: string | undefined, id: string | undefined, places: string[]]> = [];
  for (const { category, payload, productionGoodsIds, usageGoodsIds } of records) {
    const ore = (payload ?? {}) as OrePayload;
    const places = Object.values(ore.dimensionGoodsIds ?? {});
    if (category === 'gt-ore-vein')
      for (const { goodsIds = [], oreGoodsId } of ore.layers ?? [])
        add(goodsIds.find((id) => RAW.test(id)) ?? oreGoodsId, places);
    else if (category === 'gt-small-ore') {
      const forms = ore.goodsIds ?? [];
      crushed.push([
        forms.find((id) => RAW.test(id)),
        forms.find((id) => CRUSHED.test(id)),
        places,
      ]);
    } else
      for (const id of productionGoodsIds ?? [])
        add(
          id,
          (usageGoodsIds ?? []).filter((place) => PLACE.test(place)),
        );
  }
  // Of an ore that also comes in veins, the raw form stands for both.
  for (const [raw, id, places] of crushed) add(raw && found.has(raw) ? raw : id, places);
  return [
    ...BASICS.map((id) => ({ id, stage: 0, places: [] })),
    ...DROPS.map((id) => ({ id, stage: MOB_FARM, places: [] })),
    ...[...found]
      .filter(([id]) => !BASICS.includes(id))
      .map(([id, all]) => {
        const places = [...all].sort((one, other) => stageAt(one) - stageAt(other));
        return { id, places, stage: places.length ? stageAt(places[0]!) : 9 };
      }),
  ];
}
