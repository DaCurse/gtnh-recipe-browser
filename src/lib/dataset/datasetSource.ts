import type { PreparedCatalog } from '../catalog/preparedCatalogCache';
import type { ChainGraph } from '../finder/recipeChain';
import type { CatalogEntry } from '../types';
import type {
  DatasetAsset,
  DatasetManifest,
  PackedGoodsDetail,
  PackedIngredientGroup,
  PackedOreDictionary,
  PackedRecipe,
  PackedSpecialRecord,
} from './datasetSchema';
import type { StoreVersion } from './store/storeFormat';

export type LoadReport = (percent: number, stage: string) => void;
export type PackedGroup = PackedOreDictionary | PackedIngredientGroup;

/** Reads one version from the network or from this device. Everything it returns is verified. */
export interface DatasetSource {
  readonly description: StoreVersion;
  readonly url: string;
  readonly manifest: DatasetManifest;
  readonly cacheVersion: number;
  /** Different for every item list. */
  readonly catalogKey: string;
  /** Everything that offline use needs. */
  readonly assets: readonly DatasetAsset[];
  /** Hashes of the assets that the item list is made from. */
  readonly catalogHashes: ReadonlySet<string>;
  buildCatalog(report: LoadReport): Promise<PreparedCatalog>;
  /** The details of an item, together with those of the items stored next to it. */
  details(id: string): Promise<ReadonlyMap<string, PackedGoodsDetail>>;
  groups(shard: DatasetManifest['ingredientGroupShards'][number]): Promise<PackedGroup[]>;
  recipes(shard: DatasetManifest['recipeShards'][number]): Promise<PackedRecipe[]>;
  special(shard: DatasetManifest['specialDataShards'][number]): Promise<PackedSpecialRecord[]>;
  /** A part that only some versions have. */
  optionalPart<T>(key: string): Promise<T | undefined>;
  chainGraph(signal?: AbortSignal): Promise<ChainGraph>;
  /** One entry with its details, without the item list. */
  entry(
    id: string,
    report: (percent: number) => void,
    signal: AbortSignal,
  ): Promise<CatalogEntry | undefined>;
}

export async function openDatasetSource(
  description: StoreVersion,
  url: string,
  datasetId: string,
): Promise<DatasetSource> {
  const { StoreDataset } = await import('./store/storeSource');
  return new StoreDataset(description, url, datasetId);
}
