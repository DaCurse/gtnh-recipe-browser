import type { DatasetVersion, RecipeLayout } from '../types';
import type { PackedRelationList } from './packedRelations';
import type { MinecraftFormattingSpan } from '../ui/minecraftText';

/** A run of complete encoded values in an immutable compressed record page. */
export type RecordPageSelection = [pageIndex: number, first: number, count: number];

export interface VersionsIndex {
  schemaVersion: number;
  versions: DatasetVersion[];
  rollout?: { epoch: number; targetDatasetId: string };
}

export interface DatasetAsset {
  segments?: RecordPageSelection[] | string;
  /** Where the asset starts in a larger file. */
  offset?: number;
  oversizedSingleton?: boolean;
  id: string;
  url: string;
  bytes: number;
  sha256: string;
  encoding: 'gzip' | 'identity';
  family?: 'bootstrap' | 'goods-details' | 'ingredient-groups' | 'recipes' | 'special';
}

interface CatalogAsset extends DatasetAsset {
  role: 'core' | 'goods' | 'goodsSearch' | 'recipeTypes' | 'recipeRemaps' | 'specialMetadata';
  part: number;
  goodsCount: number;
  recordCount?: number;
  prefix?: string;
  logicalId: string;
  oversizedSingleton?: boolean;
}

interface GoodsDetailShardAsset extends DatasetAsset {
  kind: 'goodsDetails';
  part: number;
  recordCount: number;
  prefix: string;
  logicalId: string;
}

interface IngredientGroupShardAsset extends DatasetAsset {
  kind: 'ingredientGroups';
  part: number;
  recordCount: number;
  prefix: string;
  logicalId: string;
}

interface RecipeShardAsset extends DatasetAsset {
  recipeTypeId: string;
  recipeTypeOrder: number;
  part: number;
  recipeCount: number;
  prefix: string;
  logicalId: string;
  oversizedSingleton?: boolean;
}

interface IconSheetAsset extends DatasetAsset {
  columns: number;
}

interface SpecialDataShardAsset extends DatasetAsset {
  kind: 'specialData';
  specialViewTypeId: string;
  specialViewTypeOrder: number;
  part: number;
  recordCount: number;
  prefix: string;
  logicalId: string;
  oversizedSingleton?: boolean;
}

/** How many recipes share an NEI handler ID and a voltage tier. Either can be missing. */
export type RecipeCount = [count: number, neiHandlerId: string | null, voltageTier: number | null];

export interface DatasetManifest {
  source?: { dataSha256: string };
  formatVersion: 7;
  datasetId: string;
  gtnhVersion: string;
  revision: string;
  displayName: string;
  catalogAssets: CatalogAsset[];
  goodsDetailShards: GoodsDetailShardAsset[];
  ingredientGroupShards: IngredientGroupShardAsset[];
  recipeShards: RecipeShardAsset[];
  /** By recipe type. They tell how long a machine's list is before it loads. */
  recipeCounts?: Record<string, RecipeCount[]>;
  iconSheets: IconSheetAsset[];
  specialDataShards: SpecialDataShardAsset[];
  recordPages: DatasetAsset[];
  assetStore: 'global-sha256';
  sharedLayout: {
    schemaVersion: 1;
    layoutSha256: string;
    targets: {
      recipes: number;
      goods: number;
      goodsMetadata: number;
      special: number;
      oreDictionaries: number;
    };
    prefixes: {
      recipeTypes: Record<string, string[]>;
      goods: string[];
      oreDictionaries: string[];
      specialViews: Record<string, string[]>;
    };
  };
  totals: {
    /** Items and fluids. */
    searchableEntries: number;
    recipes: number;
    /** Older data has multiblocks without a total. */
    multiblocks?: number;
    assets: number;
    offlineBytes: number;
    specialRecords: number;
  };
}

export interface PackedGoods {
  id: string;
  name: string;
  mod: string;
  kind: 'item' | 'fluid';
  tooltip: string | null;
  internalName: string;
  unlocalizedName: string;
  nbt: string | null;
  variantNbtKey?: string;
  tooltipId?: string | null;
  /** Stored in a separate metadata record family rather than intrinsic goods identity. */
  numericId?: number;
  damage?: number;
  searchMask: number[];
  searchable: boolean;
  icon: { sheetId: string; index: number } | null;
  productionShards: string[];
  usageShards: string[];
  productionCount: number;
  usageCount: number;
  specialProductionShards?: string[];
  specialUsageShards?: string[];
  specialProductionLookupIds?: string[];
  specialUsageLookupIds?: string[];
  specialProductionCount?: number;
  specialUsageCount?: number;
  container?: {
    fluidId: string;
    amount: number;
    emptyItemId: string | null;
  } | null;
  containerItemIds?: string[];
}

/** Lazy relations and precomputed matching scope for one exact goods record. */
export interface PackedGoodsDetail {
  id: string;
  nbt?: string | null;
  tooltip?: string | null;
  tooltipFormats?: MinecraftFormattingSpan[];
  numericId?: number;
  unlocalizedName?: string;
  productionShards: string[];
  usageShards: string[];
  productionCount: number;
  usageCount: number;
  specialProductionShards: string[];
  specialUsageShards: string[];
  specialProductionLookupIds?: string[];
  specialUsageLookupIds?: string[];
  specialProductionCounts?: Record<string, number>;
  specialUsageCounts?: Record<string, number>;
  specialProductionCount: number;
  specialUsageCount: number;
  productionMatchIds: string[];
  usageMatchIds: string[];
  specialProductionMatchIds: string[];
  specialUsageMatchIds: string[];
  productionOreDictionaryId?: string;
  oreDictionaryIds: string[];
  container?: PackedGoods['container'];
  containerItemIds?: string[];
  machineCapabilities?: import('../types').MachineRecipeCapability[];
}

export interface PackedGoodsDetailsShard {
  schemaVersion: 6;
  kind: 'goodsDetails';
  logicalId: string;
  prefix: string;
  goods: PackedGoodsDetail[];
  goodsMetadata?: Array<{ id: string; numericId?: number }>;
  goodsTooltips?: Array<{ id: string; formats: MinecraftFormattingSpan[] }>;
  lists?: PackedRelationList[];
}

export interface PackedIngredientGroupsShard {
  schemaVersion: 6;
  kind: 'ingredientGroups';
  logicalId: string;
  prefix: string;
  ingredientGroups: Array<PackedOreDictionary | PackedIngredientGroup>;
  lists?: PackedRelationList[];
}

export interface PackedRecipeType {
  id: string;
  name: string;
  order: number;
  shapeless: boolean;
  dimensions: RecipeLayout;
  defaultCrafter: { id: string } | null;
  singleblocks: Array<{ id: string; maxVoltageTier?: number }>;
  multiblocks: Array<{ id: string }>;
  additionalCrafters?: import('../recipes/recipePresentation').AdditionalCrafter[];
}

export interface PackedOreDictionary {
  id: string;
  itemIds: string[];
  kind?: 'oreDict';
  specialProductionShards?: string[];
  specialUsageShards?: string[];
  specialProductionLookupIds?: string[];
  specialUsageLookupIds?: string[];
  specialProductionCounts?: Record<string, number>;
  specialUsageCounts?: Record<string, number>;
  specialProductionCount?: number;
  specialUsageCount?: number;
  productionShards?: string[];
  usageShards?: string[];
  productionCount?: number;
  usageCount?: number;
  productionMatchIds?: string[];
  usageMatchIds?: string[];
  specialProductionMatchIds?: string[];
  specialUsageMatchIds?: string[];
  machineCapabilities?: import('../types').MachineRecipeCapability[];
}

export interface PackedIngredientGroup extends Omit<PackedOreDictionary, 'kind'> {
  kind: 'itemGroup';
}

export interface PackedCatalog {
  datasetId: string;
  goods: PackedGoods[];
  recipeTypes: PackedRecipeType[];
  oreDictionaries: PackedOreDictionary[];
  ingredientGroups?: PackedIngredientGroup[];
  serviceItemIds?: string[];
  obsoleteRecipeRemaps?: Record<string, string>;
  specialViewTypes?: Array<{
    id: string;
    label: string;
    serviceIconId: string;
    recordCount?: number;
  }>;
  specialServiceIcons?: Array<{
    id: string;
    label: string;
    goodsId?: string;
    searchable: false;
    icon: { sheetId: string; index: number } | null;
  }>;
  neiHandlers?: PackedNeiHandler[];
  neiSettings?: { jeiStyleRecipeCatalysts: number };
}

interface PackedCatalogCore extends Omit<PackedCatalog, 'goods' | 'datasetId'> {
  schemaVersion: 6;
  kind: 'core';
  logicalId: string;
}

export interface PackedCatalogGoods {
  schemaVersion: 6;
  kind: 'goods';
  logicalId: string;
  prefix: string;
  goods: Array<
    Partial<PackedGoods> & Pick<PackedGoods, 'id' | 'name' | 'nbt' | 'searchable' | 'icon'>
  >;
}

interface PackedCatalogRecipeTypes {
  schemaVersion: 6;
  kind: 'recipeTypes';
  logicalId: string;
  recipeTypes: PackedRecipeType[];
}

interface PackedCatalogRecipeRemaps {
  schemaVersion: 6;
  kind: 'recipeRemaps';
  logicalId: string;
  obsoleteRecipeRemaps: Record<string, string>;
}

export type PackedCatalogMetadata =
  | PackedCatalogCore
  | PackedCatalogRecipeTypes
  | PackedCatalogRecipeRemaps
  | PackedCatalogSpecialMetadata;

interface PackedCatalogSpecialMetadata {
  schemaVersion: 6;
  kind: 'specialMetadata';
  logicalId: string;
  specialViewTypes: NonNullable<PackedCatalog['specialViewTypes']>;
  specialServiceIcons: NonNullable<PackedCatalog['specialServiceIcons']>;
  /** NEI's handler registry; absent from datasets exported before the capture. */
  neiHandlers?: PackedNeiHandler[];
  neiSettings?: { jeiStyleRecipeCatalysts: number };
}

/** One NEI recipe handler (a tab), as NEI 2.8.176-GTNH registers it. */
export interface PackedNeiHandler {
  id: string;
  /** Handler class; with `name`, the key of its captured background art. */
  class: string;
  /** NEI's handlerordering.csv / hiddenhandlers.cfg identity. */
  key: string;
  /** getRecipeTabName(): the tab tooltip. */
  name: string;
  /** getRecipeName(): the page title. */
  recipeName: string;
  order: number;
  hidden: boolean;
  /** Text icon NEI draws without a HandlerInfo icon. */
  glyph: string;
  allRecipes: number;
  catalystGoodsIds: string[];
  seedRecipeInputs?: string[];
  /** Position in NEI's Recipes / Usages query (serial handlers first). */
  craftingRank?: number;
  usageRank?: number;
  iconGoodsId?: string;
  gtRecipeMap?: string;
  gtCategory?: string;
  recipeTypeIds: string[];
  specialViewTypeId?: string;
  lookup?: 'native' | 'roles';
  /** The handler answers Usages only for its catalysts, never for an ingredient. */
  recipesOnly?: boolean;
}

interface PackedIo {
  kind: 'item' | 'fluid' | 'oreDict' | 'itemGroup';
  goodsId: string;
  slot: number;
  amount: number;
  probability: number;
}

export interface PackedRecipe {
  id: string;
  recipeTypeId: string;
  inputs: PackedIo[];
  outputs: PackedIo[];
  /** NEI category handler (GT recycling, molding, …); else the type's handler. */
  neiHandlerId?: string;
  gt: {
    voltage: number;
    durationTicks: number;
    amperage: number;
    voltageTier: number;
    metadata: Array<{ key: string; value: number }>;
    circuitConflicts: number;
    specialValue: number;
  } | null;
}

export interface PackedSpecialRecord {
  id: string;
  category: string;
  title: string;
  searchText: string;
  goodsIds: string[];
  recipesLookupId: string;
  usagesLookupId: string;
  serviceIconId: string;
  payload: Record<string, unknown>;
  productionGoodsIds?: string[];
  usageGoodsIds?: string[];
  [key: string]: unknown;
}

export interface PackedSpecialShard {
  /** Version 6 stores compact records; see packedSpecial.ts. */
  schemaVersion: 5 | 6;
  kind: 'special';
  specialViewTypeId: string;
  logicalId: string;
  prefix: string;
  records: PackedSpecialRecord[];
  lists?: PackedRelationList[];
}
