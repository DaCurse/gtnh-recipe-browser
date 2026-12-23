import { catalogRegistryKey } from '../src/lib/catalog/catalogOrder';
import type { DecodedRepository } from './pack-builder/model';
import type { GeneratedPackManifest } from './pack-builder/manifest';

export function buildCatalogOrder(
  source: DecodedRepository,
  manifest: GeneratedPackManifest,
  itemSubtypes?: readonly string[],
): string {
  const ids = new Map<string, number>();
  for (const item of [...source.items, ...source.fluids]) {
    const key = catalogRegistryKey(item.id);
    const previous = ids.get(key);
    if (
      !Number.isSafeInteger(item.numericId) ||
      item.numericId < 0 ||
      (previous !== undefined && previous !== item.numericId)
    )
      throw new Error(`Conflicting registry ID: ${key}`);
    ids.set(key, item.numericId);
  }
  return JSON.stringify({
    schemaVersion: 1,
    datasetId: manifest.datasetId,
    sourceDataSha256: manifest.source.dataSha256,
    registryIds: Object.fromEntries([...ids].sort(([a], [b]) => a.localeCompare(b))),
    ...(itemSubtypes && {
      subtypes: itemSubtypes.map((name) => `i:${name}`).filter((key) => ids.has(key)),
    }),
  });
}
