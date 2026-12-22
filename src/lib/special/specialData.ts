import type { CatalogEntry, RecipeView } from '../types';

/**
 * The browser-facing contract for NEI's non-recipe pages.
 *
 * The exporter is allowed to evolve its packed representation independently
 * of the UI.  DatasetRepository exposes these already materialized records
 * through the optional SpecialRepository interface below; datasets without
 * the special overlay simply do not implement it and therefore render no
 * special tabs.
 */

const SPECIAL_CATEGORIES = [
  'crop',
  'cropPool',
  'cropBreeding',
  'gtOreVein',
  'gtSmallOre',
  'meteorRitual',
  'lootBag',
  'vending',
  'worldgenLoot',
  'oreProcessing',
  'mob-info',
  'infernal-drops',
  'botania-pure-daisy',
  'botania-mana-pool',
  'botania-petal-apothecary',
  'botania-runic-altar',
  'botania-elven-trade',
  'botania-brewery',
  'botania-floating-flowers',
  'botania-lexica',
  'blood-magic-alchemy',
  'blood-magic-altar',
  'blood-magic-calcinator',
  'blood-magic-orb-shaped',
  'tinkers-casting-table',
  'tinkers-smeltery-melting',
  'gt-material-tools',
  'gt-material-parts',
  'gt-circuits',
  'gt-lenses',
] as const;

// Legacy inferred ore graphs remain disabled. RecipeBrowserState enables the
// native replacement only after loading an index bound to the exact dataset.
const DISABLED_SPECIAL_VIEW_TYPES = new Set(['gt-ore-processing']);

export type SpecialCategory = (typeof SPECIAL_CATEGORIES)[number];

export interface SpecialViewType {
  id: string;
  label: string;
  shortLabel?: string;
  category?: SpecialCategory | string;
  iconId?: string;
  serviceIconId?: string;
  recordCount?: number;
  glyph?: string;
  order?: number;
}

interface SpecialServiceIcon {
  id: string;
  label: string;
  goodsId?: string;
  searchable: false;
  icon?: CatalogEntry['icon'] | null;
}

export interface SpecialGoods {
  goodsId: string;
  /** Stack sizes parallel to the native handler's cycling alternatives. */
  alternativeAmounts?: number[];
  /** Catalog-resolved name included in browser exports for human readability. */
  name?: string;
  amount?: number;
  minAmount?: number;
  maxAmount?: number;
  chance?: number;
  weight?: number;
  limit?: number;
  estimatedAmount?: number;
  /** Optional plain-text annotations rendered below the catalog tooltip body. */
  tooltipNotes?: string[];
  /** A human-readable label for empty/service or unresolved references. */
  label?: string;
  role?: 'input' | 'output' | 'reagent' | 'currency' | 'filler' | 'tool' | string;
  alternatives?: string[];
  /** Catalog-resolved names corresponding to alternatives, when available. */
  alternativeNames?: string[];
  oreDictionaryId?: string;
}

export interface SpecialDrop extends SpecialGoods {
  minAmount?: number;
  maxAmount?: number;
  weight?: number;
  fortune?: [number, number, number, number];
  limit?: number;
  groupId?: string;
  groupLabel?: string;
  randomAmount?: boolean;
}

interface CropSpecialPayload {
  cropName?: string;
  tier?: number;
  duration?: number;
  multiplier?: number;
  biomes?: string[];
  /** Named ore-dictionary soil requirements, with concrete-stack fallback. */
  soils?: Array<string | SpecialGoods>;
  /** Named ore-dictionary subsoil/under-block requirements, with fallback. */
  underBlocks?: Array<string | SpecialGoods>;
  requirements?: string[];
  drops?: SpecialDrop[];
  /** Crop-wide harvest probability; drop chances are relative table weights. */
  dropChance?: number;
  poolId?: string;
  poolLabel?: string;
  parents?: string[];
  parentCount?: 2 | 4 | number;
  machineOnly?: boolean;
}

interface VeinSpecialPayload {
  veinName?: string;
  /** Small-ore material and amount fields use the same renderer contract. */
  material?: string;
  amount?: number;
  biome?: string;
  layers?: Array<{
    name?: string;
    role?: string;
    material?: string;
    goodsIds?: string[];
    oreDictionaryId?: string;
    oreDictionary?: string;
    minHeight?: number;
    maxHeight?: number;
    weight?: number;
    chance?: number;
    ores?: SpecialGoods[];
  }>;
  minHeight?: number;
  maxHeight?: number;
  weight?: number;
  dimensions?: Array<string | number>;
  /** Runtime-retained gtneioreplugin dimension-display item IDs by dimension. */
  dimensionGoodsIds?: Record<string, string>;
  /** Per-dimension generation height overrides from GT's vein registry. */
  dimensionHeights?: Record<string, { minY?: number; maxY?: number } | string>;
  dimensionChance?: Record<string, number>;
  ores?: SpecialGoods[];
  representativeOres?: Array<string | SpecialGoods>;
  representativeDusts?: Array<string | SpecialGoods>;
  overrides?: string[];
  potentialDrops?: SpecialDrop[];
}

interface MeteorSpecialPayload {
  focus?: SpecialGoods;
  lpCost?: number;
  radius?: number;
  ritual?: string;
  crystal?: string;
  fillerRatio?: number;
  outputs?: SpecialDrop[];
  estimatedAmounts?: Record<string, number>;
  reagents?: Array<SpecialGoods & { effect?: string }>;
  requirements?: string[];
}

interface LootBagSpecialPayload {
  bag?: SpecialGoods;
  groupId?: string;
  groups?: Array<{
    id?: string;
    label?: string;
    weight?: number;
    inherited?: boolean;
    alternatives?: SpecialDrop[];
    drops?: SpecialDrop[];
    limit?: number;
  }>;
  drops?: SpecialDrop[];
  fortune?: Record<string, number[]>;
  limits?: Record<string, number>;
  trashGroup?: string;
}

interface VendingSpecialPayload {
  machine?: SpecialGoods;
  currencies?: SpecialGoods[];
  inputs?: SpecialGoods[];
  outputs?: SpecialGoods[];
  requirements?: string[];
  consumedInputs?: string[];
  nonConsumedInputs?: string[];
  staticRequirement?: string;
}

export interface WorldgenSpecialPayload {
  source?: 'forge' | 'roguelike' | 'twilightForest' | string;
  table?: string;
  dimensions?: Array<string | number>;
  drops?: SpecialDrop[];
  minAmount?: number;
  maxAmount?: number;
  weight?: number;
  chance?: number;
}

interface OreProcessingStage {
  id: string;
  machine: string;
  machineId?: string;
  rank?: number;
  inputs?: SpecialGoods[];
  outputs?: SpecialDrop[];
  branches?: string[];
  kind?: 'normal' | 'chemicalBath' | 'sifter' | string;
  probability?: number;
}

interface OreProcessingSpecialPayload {
  source?: SpecialGoods;
  result?: SpecialGoods;
  stages: OreProcessingStage[];
  nodes?: SpecialProcessingNode[];
  edges?: SpecialProcessingEdge[];
}

interface SpecialProcessingNode {
  id: string;
  label: string;
  kind?: 'source' | 'machine' | 'result' | 'probability' | 'reagent' | string;
  goodsId?: string;
  machineId?: string;
  rank?: number;
  width?: number;
  height?: number;
  branch?: string;
}

interface SpecialProcessingEdge {
  from: string;
  to: string;
  chance?: number;
  label?: string;
  branch?: string;
}

type SpecialPayload =
  | CropSpecialPayload
  | VeinSpecialPayload
  | MeteorSpecialPayload
  | LootBagSpecialPayload
  | VendingSpecialPayload
  | WorldgenSpecialPayload
  | OreProcessingSpecialPayload;

export interface SpecialRecord {
  id: string;
  category: SpecialCategory | string;
  title: string;
  subtitle?: string;
  searchText?: string;
  lookupId?: string;
  recipesLookupId?: string;
  usagesLookupId?: string;
  serviceIconId?: string;
  goodsIds?: string[];
  /** Catalog-resolved names corresponding to goodsIds, for browser exports. */
  goodsNames?: string[];
  productionGoodsIds?: string[];
  /** Catalog-resolved names corresponding to productionGoodsIds, for browser exports. */
  productionGoodsNames?: string[];
  usageGoodsIds?: string[];
  /** Catalog-resolved names corresponding to usageGoodsIds, for browser exports. */
  usageGoodsNames?: string[];
  inputs?: SpecialGoods[];
  outputs?: SpecialDrop[];
  payload: SpecialPayload | Record<string, unknown>;
  order?: number;
}

export interface SpecialLoadProgress {
  loadedShards: number;
  totalShards: number;
  batch: SpecialRecord[];
}

/** Optional surface implemented by the canonical DatasetRepository. */
export interface SpecialRepository {
  countFor?: (entryId: string, view: RecipeView, viewType: string) => number | undefined;
  readonly specialViewTypes?: readonly SpecialViewType[];
  readonly specialServiceIcons?: readonly SpecialServiceIcon[];
  specialFor?: (
    entryId: string,
    view: RecipeView,
    viewType: string,
    onProgress?: (progress: SpecialLoadProgress) => void,
    signal?: AbortSignal,
  ) => Promise<SpecialRecord[]>;
  specialForAll?: (
    view: RecipeView,
    viewType: string,
    onProgress?: (progress: SpecialLoadProgress) => void,
    signal?: AbortSignal,
  ) => Promise<SpecialRecord[]>;
  /** Alias accepted while the repository is being migrated. */
  specialRecordsFor?: SpecialRepository['specialFor'];
  /** Alias accepted while the repository is being migrated. */
  specialRecordsForAll?: SpecialRepository['specialForAll'];
}

export function specialRepository(value: unknown): SpecialRepository {
  return value as SpecialRepository;
}

export function specialCategory(value: string): SpecialCategory | undefined {
  if ((SPECIAL_CATEGORIES as readonly string[]).includes(value)) {
    return value as SpecialCategory;
  }
  const aliases: Record<string, SpecialCategory> = {
    'crop-output': 'crop',
    'crop-outputs': 'crop',
    'mutation-pool': 'cropPool',
    'mutation-pools': 'cropPool',
    'crop-breeding': 'cropBreeding',
    'gt-ore-vein': 'gtOreVein',
    'gt-ore-veins': 'gtOreVein',
    'gt-small-ore': 'gtSmallOre',
    'gt-small-ores': 'gtSmallOre',
    'meteor-ritual': 'meteorRitual',
    'meteor-rituals': 'meteorRitual',
    'loot-bag': 'lootBag',
    lootbags: 'lootBag',
    'vending-trade': 'vending',
    'vending-trades': 'vending',
    'worldgen-loot': 'worldgenLoot',
    'gt-ore-processing': 'oreProcessing',
    cropOutput: 'crop',
    cropOutputs: 'crop',
    mutationPool: 'cropPool',
    mutationPools: 'cropPool',
    breeding: 'cropBreeding',
    directCropBreeding: 'cropBreeding',
    vein: 'gtOreVein',
    oreVein: 'gtOreVein',
    smallOre: 'gtSmallOre',
    meteor: 'meteorRitual',
    ritual: 'meteorRitual',
    loot: 'lootBag',
    enhancedLootBag: 'lootBag',
    vendingMachine: 'vending',
    worldGenLoot: 'worldgenLoot',
    oreProcess: 'oreProcessing',
    oreProcessingGraph: 'oreProcessing',
  };
  return aliases[value];
}

/**
 * Lookup IDs are deliberately opaque to the UI, but the exporter keeps the
 * category token immediately after `special:`.  The token is useful for
 * deciding which NEI tabs can have data before the first shard is fetched.
 * Keep this adapter here so aliases and the packed category IDs do not drift
 * between the browser state and the exporter.
 */
const SPECIAL_LOOKUP_PREFIXES: Record<SpecialCategory, readonly string[]> = {
  crop: ['crop'],
  cropPool: ['pool'],
  cropBreeding: ['breeding'],
  gtOreVein: ['vein'],
  gtSmallOre: ['small-ore'],
  meteorRitual: ['meteor'],
  lootBag: ['lootbag'],
  vending: ['vending'],
  worldgenLoot: ['worldgen'],
  oreProcessing: ['ore-processing'],
  'mob-info': ['mob-info'],
  'infernal-drops': ['infernal-drops'],
  'botania-pure-daisy': ['botania-pure-daisy'],
  'botania-mana-pool': ['botania-mana-pool'],
  'botania-petal-apothecary': ['botania-petal-apothecary'],
  'botania-runic-altar': ['botania-runic-altar'],
  'botania-elven-trade': ['botania-elven-trade'],
  'botania-brewery': ['botania-brewery'],
  'botania-floating-flowers': ['botania-floating-flowers'],
  'botania-lexica': ['botania-lexica'],
  'blood-magic-alchemy': ['blood-magic-alchemy'],
  'blood-magic-altar': ['blood-magic-altar'],
  'blood-magic-calcinator': ['blood-magic-calcinator'],
  'blood-magic-orb-shaped': ['blood-magic-orb-shaped'],
  'tinkers-casting-table': ['tinkers-casting-table'],
  'tinkers-smeltery-melting': ['tinkers-smeltery-melting'],
  'gt-material-tools': ['gt-material-tools'],
  'gt-material-parts': ['gt-material-parts'],
  'gt-circuits': ['gt-circuits'],
  'gt-lenses': ['gt-lenses'],
};

export function specialLookupMatchesView(lookupId: string, viewTypeId: string): boolean {
  // Generic NEI handler pages: record IDs start with their category.
  if (viewTypeId.startsWith('nei-')) return lookupId.startsWith(`special:${viewTypeId}:`);
  const category = specialCategory(viewTypeId);
  if (!category) return false;
  return SPECIAL_LOOKUP_PREFIXES[category].some((prefix) =>
    lookupId.startsWith(`special:${prefix}:`),
  );
}

export function specialLabel(viewType: SpecialViewType): string {
  return viewType.shortLabel || viewType.label || viewType.id;
}

// GTNH 2.9.0 config/NEI/handlerordering.csv. NEI sorts priorities ascending;
// handlers absent from that file use zero. Keep exported order for ties.
const LEGACY_SPECIAL_PRIORITIES: Partial<Record<SpecialCategory, number>> = {
  oreProcessing: -1000,
  lootBag: 99,
  worldgenLoot: 100,
  vending: 101,
};
export function compareLegacySpecialViewTypes(
  left: SpecialViewType,
  right: SpecialViewType,
): number {
  const priority = (view: SpecialViewType) => {
    const category = specialCategory(view.id) ?? specialCategory(view.category ?? '');
    return category ? (LEGACY_SPECIAL_PRIORITIES[category] ?? 0) : 0;
  };
  return (
    priority(left) - priority(right) ||
    (left.order ?? 0) - (right.order ?? 0) ||
    left.id.localeCompare(right.id)
  );
}

export function isSpecialViewEnabled(viewTypeId: string): boolean {
  return !DISABLED_SPECIAL_VIEW_TYPES.has(viewTypeId);
}

/**
 * Readable fallback for legacy CropsNH language keys when an older sidecar
 * predates runtime localization.  New exports carry the localized value, but
 * keeping this deterministic fallback makes the published pack self-healing.
 */
export function humanizeSpecialName(value: string): string {
  const candidate = value
    .trim()
    .replace(/^Mutation Pool:\s*/i, '')
    .replace(/^cropsnh_(?:crops|mutationPool)\./i, '')
    .replace(/^cropsnh:/i, '')
    .replace(/[._-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  if (!candidate) return value;
  return candidate.replace(
    /(^|\s)([a-z])/g,
    (_match, prefix: string, letter: string) => `${prefix}${letter.toUpperCase()}`,
  );
}

/**
 * GT5-Unofficial names veins and small ores with registry keys such as
 * `ore.mix.copper` and `ore.small.copper`.  NEI's GT Ore Plugin removes that
 * registry prefix and displays the localized material name, so keep the
 * browser's legacy sidecar titles readable even when no localized title was
 * emitted by the exporter.
 */
export function humanizeGtOreName(value: string): string {
  const candidate = value
    .trim()
    .replace(/^GT\s+(?:Small\s+)?Ore(?:\s+Vein)?\s*:\s*/i, '')
    .replace(/^ore\.(?:mix|small)\./i, '')
    .replace(/^ore(?:Mix|Small)[._-]/i, '')
    .trim();
  return humanizeSpecialName(candidate || value);
}

/**
 * GT NEI's dimension-display item is keyed by the plugin's abbreviation, not
 * by the full/internal world name carried in the special sidecar.  New
 * exports provide `dimensionGoodsIds` directly; this registry-backed fallback
 * keeps the published pre-rework pack correct without inventing an icon.
 */
const GT_DIMENSION_DISPLAY_ABBREVIATIONS: Record<string, string> = {
  '-1': 'Ne',
  '0': 'Ow',
  '1': 'ED',
  an: 'An',
  anubis: 'An',
  asteroids: 'As',
  barnardc: 'BC',
  barnarde: 'BE',
  barnardf: 'BF',
  barnarda2: 'BC',
  barnarda4: 'BE',
  barnarda5: 'BF',
  alphacentauribb: 'CB',
  centauribb: 'CB',
  callisto: 'Ca',
  ceres: 'Ce',
  t10deepdark: 'DD',
  underdark: 'DD',
  dimensiondarkworld: 'Eg',
  toxic: 'Eg',
  toxiceverglades: 'Eg',
  deimos: 'De',
  farendasteroids: 'EA',
  endasteroid: 'EA',
  theend: 'ED',
  end: 'ED',
  ed: 'ED',
  enceladus: 'En',
  europa: 'Eu',
  ganymede: 'Ga',
  ganymed: 'Ga',
  haumea: 'Ha',
  horus: 'Ho',
  io: 'Io',
  iojupiter: 'Io',
  kuiperbelt: 'KB',
  asteroidbeltmehen: 'MB',
  mehenbelt: 'MB',
  makemake: 'MM',
  mars: 'Ma',
  mercury: 'Me',
  maahes: 'Mh',
  miranda: 'Mi',
  moon: 'Mo',
  nether: 'Ne',
  ne: 'Ne',
  neper: 'Np',
  oberon: 'Ob',
  overworld: 'Ow',
  ow: 'Ow',
  phobos: 'Ph',
  pluto: 'Pl',
  proteus: 'Pr',
  ross128ba: 'Ra',
  ross128b: 'Rb',
  seth: 'Se',
  tcetie: 'TE',
  twilight: 'TF',
  twilightforest: 'TF',
  tf: 'TF',
  titan: 'Ti',
  triton: 'Tr',
  vegab: 'VB',
  vega1: 'VB',
  venus: 'Ve',
};

function normalizedDimensionKey(value: string): string {
  return value.toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
}

const GT_DIMENSION_DISPLAY_ORDER = [
  'Ow',
  'Ne',
  'TF',
  'ED',
  'EA',
  'Eg',
  'Mo',
  'De',
  'Ma',
  'Ph',
  'As',
  'Ca',
  'Ce',
  'Eu',
  'Ga',
  'Rb',
  'Io',
  'Me',
  'Ve',
  'En',
  'Mi',
  'Ob',
  'Ti',
  'Ra',
  'Pr',
  'Tr',
  'Ha',
  'KB',
  'MM',
  'Pl',
  'BC',
  'BE',
  'BF',
  'CB',
  'TE',
  'VB',
  'An',
  'Ho',
  'Mh',
  'MB',
  'Np',
  'Se',
  'DD',
] as const;

export function gtDimensionDisplayOrder(dimension: string): number {
  const rawKey = dimension.trim().toLocaleLowerCase();
  const abbreviation =
    GT_DIMENSION_DISPLAY_ABBREVIATIONS[rawKey] ??
    GT_DIMENSION_DISPLAY_ABBREVIATIONS[normalizedDimensionKey(dimension)];
  const index = abbreviation
    ? GT_DIMENSION_DISPLAY_ORDER.indexOf(
        abbreviation as (typeof GT_DIMENSION_DISPLAY_ORDER)[number],
      )
    : -1;
  return index < 0 ? Number.MAX_SAFE_INTEGER : index;
}

export function gtDimensionDisplayGoodsId(
  dimension: string,
  resolve: SpecialResolver,
  explicitId?: string,
): string | undefined {
  const rawDimensionKey = dimension.trim().toLocaleLowerCase();
  const abbreviation =
    GT_DIMENSION_DISPLAY_ABBREVIATIONS[rawDimensionKey] ??
    GT_DIMENSION_DISPLAY_ABBREVIATIONS[normalizedDimensionKey(dimension)];
  const candidates = [
    explicitId,
    dimension.startsWith('i:') ? dimension : undefined,
    `i:gtneioreplugin:blockDimensionDisplay_${dimension}:0`,
    `i:gtneioreplugin:blockDimensionDisplay_${abbreviation ?? ''}:0`,
  ].filter((candidate): candidate is string => Boolean(candidate));
  return candidates.find((candidate) => resolve(candidate)?.kind === 'item');
}

export function specialSearchText(record: SpecialRecord): string {
  const payload = record.payload as unknown as Record<string, unknown>;
  const flatten = (value: unknown): string => {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    if (Array.isArray(value)) return value.map(flatten).join(' ');
    if (typeof value === 'object') return Object.values(value).map(flatten).join(' ');
    return '';
  };
  return [
    record.id,
    record.category,
    record.title,
    record.subtitle,
    record.searchText,
    record.lookupId,
    record.recipesLookupId,
    record.usagesLookupId,
    ...(record.goodsIds ?? []),
    flatten(
      record.category === 'mob-info'
        ? Object.fromEntries(Object.entries(payload).filter(([key]) => key !== 'portraitPng'))
        : payload,
    ),
  ]
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase();
}

export function displaySpecialAmount(value: number | undefined, fluid = false): string {
  if (value === undefined || !Number.isFinite(value)) return '';
  const suffix = fluid ? 'L' : '';
  if (value >= 1_000_000_000) return `${Number((value / 1_000_000_000).toFixed(1))}B${suffix}`;
  if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(1))}M${suffix}`;
  if (value >= 10_000) return `${Number((value / 1_000).toFixed(1))}k${suffix}`;
  return `${value}${suffix}`;
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Accept raw NESQL ore-dictionary IDs while reading older/unprocessed packs. */
function canonicalSpecialGoodsId(value: string): string {
  return value.startsWith('od~') ? `o:${value.slice(3)}` : value;
}

/** Tolerant adapters for raw sidecar payloads used by the fixture and exporter. */
export function toSpecialGoods(value: unknown): SpecialGoods | undefined {
  if (typeof value === 'string') {
    const goodsId = canonicalSpecialGoodsId(value);
    // Resolve the catalog name at render time. Storing the opaque ID as a
    // label made legacy special cards expose `i:mod:item:meta` instead of the
    // same display name used everywhere else in the browser.
    return { goodsId };
  }
  const object = objectValue(value);
  if (!object) return undefined;
  const rawId = object.goodsId ?? object.id;
  const oreDictionary = object.oreDictionary;
  const goodsId =
    typeof rawId === 'string'
      ? canonicalSpecialGoodsId(rawId)
      : typeof oreDictionary === 'string'
        ? `o:${oreDictionary}`
        : undefined;
  if (!goodsId) return undefined;
  return {
    goodsId,
    amount: typeof object.amount === 'number' ? object.amount : undefined,
    chance:
      typeof object.chance === 'number'
        ? object.chance
        : typeof object.probability === 'number'
          ? object.probability
          : undefined,
    estimatedAmount:
      typeof object.estimatedAmount === 'number' ? object.estimatedAmount : undefined,
    tooltipNotes: Array.isArray(object.tooltipNotes)
      ? object.tooltipNotes.filter(
          (note): note is string => typeof note === 'string' && note.length > 0,
        )
      : typeof object.tooltipNote === 'string' && object.tooltipNote.length > 0
        ? [object.tooltipNote]
        : undefined,
    label:
      typeof object.label === 'string'
        ? object.label
        : typeof oreDictionary === 'string'
          ? oreDictionary
          : undefined,
    role:
      typeof object.role === 'string'
        ? object.role
        : object.consumed === false
          ? 'tool'
          : undefined,
    alternatives: Array.isArray(object.alternatives)
      ? object.alternatives.filter((id): id is string => typeof id === 'string')
      : undefined,
    oreDictionaryId:
      typeof oreDictionary === 'string'
        ? `o:${oreDictionary}`
        : goodsId.startsWith('o:')
          ? goodsId
          : undefined,
  };
}

export function toSpecialGoodsList(value: unknown): SpecialGoods[] {
  if (!Array.isArray(value)) return [];
  return value.map(toSpecialGoods).filter((item): item is SpecialGoods => item !== undefined);
}

function toSpecialDrop(value: unknown): SpecialDrop | undefined {
  const goods = toSpecialGoods(value);
  if (!goods) return undefined;
  const object = objectValue(value);
  if (!object) return goods;
  return {
    ...goods,
    minAmount:
      typeof object.minAmount === 'number'
        ? object.minAmount
        : typeof object.min === 'number'
          ? object.min
          : undefined,
    maxAmount:
      typeof object.maxAmount === 'number'
        ? object.maxAmount
        : typeof object.max === 'number'
          ? object.max
          : undefined,
    weight: typeof object.weight === 'number' ? object.weight : undefined,
    limit:
      typeof object.limit === 'number'
        ? object.limit
        : typeof object.limitedDropCount === 'number'
          ? object.limitedDropCount
          : undefined,
    groupId: typeof object.group === 'string' && object.group.length > 0 ? object.group : undefined,
    groupLabel: typeof object.groupLabel === 'string' ? object.groupLabel : undefined,
    randomAmount: object.randomAmount === true,
    fortune: Array.isArray(object.fortune)
      ? (object.fortune
          .filter((entry): entry is number => typeof entry === 'number')
          .slice(0, 4) as [number, number, number, number])
      : undefined,
  };
}

export function toSpecialDrops(value: unknown): SpecialDrop[] {
  if (!Array.isArray(value)) return [];
  return value.map(toSpecialDrop).filter((item): item is SpecialDrop => item !== undefined);
}

export function boundedSpecialPage<T>(values: readonly T[], page: number, pageSize: number): T[] {
  if (!Number.isInteger(pageSize) || pageSize < 1) {
    throw new RangeError('Special page size must be a positive integer');
  }
  const safePage = Math.max(0, Math.floor(page));
  return values.slice(safePage * pageSize, (safePage + 1) * pageSize);
}

/** Entry is intentionally tiny so special renderers can share normal navigation. */
export type SpecialResolver = (id: string) => CatalogEntry | undefined;
