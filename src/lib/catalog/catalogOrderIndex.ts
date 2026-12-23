import releases from '../generated/catalog-order.json';
import { decompress, fetchVerified } from '../dataset/datasetAssets';
import { catalogRegistryKey } from './catalogOrder';
import type { CatalogEntry } from '../types';
import type { DatasetAsset, DatasetManifest } from '../dataset/datasetSchema';

interface OrderIndex {
  schemaVersion: number;
  datasetId: string;
  sourceDataSha256: string;
  registryIds: Record<string, number>;
  /** Item types that the game numbers with their metadata; absent from older datasets. */
  subtypes?: string[];
}
const registry: Record<string, { sha256: string; bytes: number }> = releases.releases;

export function catalogOrderAsset(
  manifest: DatasetManifest,
  manifestUrl: string,
): DatasetAsset | undefined {
  const descriptor = registry[manifest.datasetId];
  return descriptor
    ? {
        ...descriptor,
        id: 'catalog-order',
        encoding: 'gzip',
        url: new URL(`../../assets/sha256/${descriptor.sha256}`, manifestUrl).href,
      }
    : undefined;
}

export async function applyCatalogOrder(
  entries: CatalogEntry[],
  manifest: DatasetManifest,
  manifestUrl: string,
  readAsset?: (asset: DatasetAsset) => Promise<Uint8Array>,
): Promise<void> {
  const asset = catalogOrderAsset(manifest, manifestUrl);
  if (!asset) return;
  const bytes = await (readAsset ? readAsset(asset) : fetchVerified(asset, manifestUrl));
  const index = JSON.parse(new TextDecoder().decode(await decompress(bytes))) as OrderIndex;
  if (
    index.schemaVersion !== 1 ||
    index.datasetId !== manifest.datasetId ||
    index.sourceDataSha256 !== manifest.source?.dataSha256 ||
    !index.registryIds ||
    Object.values(index.registryIds).some((id) => !Number.isSafeInteger(id) || id < 0)
  ) {
    throw new Error('Catalogue ordering index does not match this dataset');
  }
  const subtypes = index.subtypes && new Set(index.subtypes);
  for (const entry of entries) {
    const key = catalogRegistryKey(entry.id);
    const numericId = index.registryIds[key];
    if (numericId !== undefined) entry.numericId = numericId;
    if (subtypes && entry.kind === 'item') entry.hasSubtypes = subtypes.has(key);
  }
}
