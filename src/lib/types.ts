import type { MinecraftTextLine } from './ui/minecraftText';

type Kind = 'item' | 'fluid' | 'oreDict' | 'itemGroup';
export type RecipeView = 'recipes' | 'usages' | 'machineUsages';
export type SpecialScope = 'item' | 'all';

export interface MachineRecipeCapability {
  recipeTypeId: string;
  recipeTypeName: string;
  recipeShards: string[];
  maxVoltageTier?: number | null;
}

export interface CatalogEntry {
  id: string;
  name: string;
  rawName?: string;
  mod: string;
  kind: Kind;
  internalName?: string;
  unlocalizedName?: string;
  numericId?: number;
  damage?: number;
  /** Its metadata tells items apart. Unknown for an entry loaded without the catalog. */
  hasSubtypes?: boolean;
  nbt?: string | null;
  /** Show the exact variant data as a structured tooltip section. */
  showNbt?: boolean;
  /** Bootstrap fingerprint used to group variants without loading full NBT. */
  variantNbtKey?: string;
  searchMask?: number[];
  rawTooltip?: string | null;
  formula?: string;
  tooltip: string[];
  formattedName?: MinecraftTextLine[];
  formattedTooltip?: MinecraftTextLine[];
  /** Layout hint for synthetic catalog entries such as global special views. */
  tooltipLayout?: 'standard' | 'compact';
  color: string;
  glyph: string;
  icon?: {
    id?: string;
    url: string;
    index: number;
    columns: number;
    sha256?: string;
    bytes?: number;
    encoding?: 'gzip' | 'identity';
    datasetId?: string;
  };
  productionShards?: string[];
  usageShards?: string[];
  productionCount?: number;
  usageCount?: number;
  /** NEI sidecar shards which produce or consume this goods entry. */
  specialProductionShards?: string[];
  specialUsageShards?: string[];
  /** Per-category lookup IDs used to decide which NEI special tabs apply. */
  specialProductionLookupIds?: string[];
  specialUsageLookupIds?: string[];
  specialProductionCounts?: Record<string, number>;
  specialUsageCounts?: Record<string, number>;
  specialProductionCount?: number;
  specialUsageCount?: number;
  /** Ore dictionary used when this item has no direct production recipes. */
  productionOreDictionaryId?: string;
  /** Every named Forge ore dictionary containing this exact item. */
  oreDictionaryIds?: string[];
  container?: {
    fluidId: string;
    amount: number;
    emptyItemId: string | null;
  } | null;
  containerItemIds?: string[];
  searchable?: boolean;
  /** Stable item IDs accepted by a synthetic ore-dictionary entry. */
  members?: string[];
  /** Recipe categories this item can process when used as a machine/crafter. */
  machineCapabilities?: MachineRecipeCapability[];
}

export interface CatalogBrowseEntry extends CatalogEntry {
  /** Exact stable item IDs represented by this browse row. */
  variantIds: string[];
  variantCount: number;
  variantKind: 'single' | 'exact' | 'gtOre';
  /** Client-derived labels which distinguish otherwise identical exact stacks. */
  variantLabels?: Record<string, string>;
}

export interface Ingredient {
  id: string;
  /** Catalog-resolved name included in browser exports for human readability. */
  name?: string;
  amount?: number;
  /** Recipe-specific information supplied by a verified custom machine frontend. */
  notes?: string[];
  chance?: number;
  /** Zero-based position in the matching NEI item/fluid grid. */
  slot?: number;
  kind?: 'item' | 'fluid' | 'oreDict' | 'itemGroup';
  /** Stable named dictionary or anonymous recipe-group ID. */
  ingredientGroupId?: string;
  /** Catalog-resolved name corresponding to ingredientGroupId in browser exports. */
  ingredientGroupName?: string;
  ingredientGroupKind?: 'oreDict' | 'itemGroup';
  /** Every interchangeable item accepted by a grouped ingredient. */
  alternatives?: string[];
  /** Catalog-resolved names corresponding to alternatives, when available. */
  alternativeNames?: string[];
}

export interface GridDimensions {
  columns: number;
  rows: number;
}

/**
 * Mirrors ShadowTheAge's format-v5 RecipeType.dimensions array.
 * Keeping the four grids separate preserves GT machine layouts.
 */
export interface RecipeLayout {
  itemInputs: GridDimensions;
  fluidInputs: GridDimensions;
  itemOutputs: GridDimensions;
  fluidOutputs: GridDimensions;
  shapeless?: boolean;
}

export interface Recipe {
  /** Stable source category, used to select verified machine UI geometry. */
  typeId?: string;
  gtnhVersion?: string;
  id: string;
  type: string;
  inputs: Ingredient[];
  outputs: Ingredient[];
  layout: RecipeLayout;
  duration?: string;
  /** Custom NEI frontends may draw output quantities at half size. */
  compactOutputAmounts?: boolean;
  voltage?: string;
  voltageExact?: string;
  amperage?: string;
  eu?: string;
  euExact?: string;
  euPerTick?: string;
  euPerTickExact?: string;
  /** The game's own names for the total and per-tick lines, when it uses others. */
  powerLabels?: { total: string; usage: string };
  metadata?: string[];
  crafterId?: string;
  /** Catalog-resolved name for the primary crafter, when available. */
  crafterName?: string;
  crafters?: Array<{
    id: string;
    role: 'singleblock' | 'multiblock' | 'default';
    name?: string;
  }>;
  typeIconId?: string;
  /** Catalog-resolved name for the recipe-type icon, when available. */
  typeIconName?: string;
  /** NEI category handler for a GT recipe outside its map's default category. */
  neiHandlerId?: string;
  /** NEI tab (handler ID) the recipe is listed under; the type name without a registry. */
  tab?: string;
  /** NEI tab name (getRecipeTabName) for `tab`. */
  tabLabel?: string;
  /** Raw GT circuit conflict mask retained for parity but not currently displayed. */
  circuitConflicts?: number;
  specialValue?: number;
  /** Stable client-side order derived from exporter recipe-type and shard order. */
  order?: number;
}

export interface AssetDescriptor {
  id: string;
  url: string;
  bytes: number;
  sha256: string;
  encoding: 'gzip' | 'identity';
}

export interface DatasetState {
  datasetId: string;
  gtnhVersion: string;
  revision: string;
  displayName: string;
  manifestUrl: string;
  /** Current browser-cache bookkeeping version. Missing/older values are migrated on load. */
  cacheVersion?: number;
  status: 'catalog' | 'partial' | 'complete';
  storedBytes: number;
  totalBytes: number;
  active: boolean;
  assetHashes: string[];
  updatedAt: number;
}

/** Physical/cache accounting for one installed dataset's referenced blobs. */
export interface DatasetStorageUsage {
  cachedBytes: number;
  cachedAssets: number;
  /** Bytes referenced only by this dataset; removing it would release these. */
  exclusiveBytes: number;
  exclusiveAssets: number;
  /** Bytes also referenced by at least one other installed dataset. */
  sharedBytes: number;
  sharedAssets: number;
}

export interface DatasetStorageReport {
  /** Sum of cached bytes counted once per installed dataset. */
  logicalBytes: number;
  /** Cached bytes referenced by at least one installed dataset. */
  referencedBytes: number;
  /** Logical bytes avoided by sharing exact blobs between installed datasets. */
  sharedSavingsBytes: number;
  /** Physical blobs left over from a deleted/legacy dataset. */
  untrackedBytes: number;
  sharedAssets: number;
  untrackedAssets: number;
  byDataset: Record<string, DatasetStorageUsage>;
}

export interface DatasetVersion {
  datasetId: string;
  gtnhVersion: string;
  revision: string;
  publishedAt?: string;
  packManifestUrl: string;
  catalogBytes?: number;
  offlineBytes?: number;
}

export interface ManagedDataset {
  version: DatasetVersion;
  state?: DatasetState;
  /** The dataset is stored locally but is no longer listed in the current version index. */
  stale: boolean;
  /** This is the published replacement for the active dataset revision. */
  newRevisionAvailable: boolean;
}

export interface OfflineInstallProgress {
  loadedBytes: number;
  totalBytes: number;
  completedAssets: number;
  totalAssets: number;
  currentAsset?: string;
  retry?: number;
}
