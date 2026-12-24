import { catalogRegistryKey } from './catalogOrder';
import type { CatalogEntry } from '../types';
import type { CatalogOrder } from '../dataset/store/storeFormat';

export function applyCatalogOrder(
  entries: CatalogEntry[],
  { registryIds, subtypes, blocks }: CatalogOrder,
): void {
  const numericIds = new Map(registryIds);
  const withSubtypes = subtypes && new Set(subtypes);
  for (const entry of entries) {
    const key = catalogRegistryKey(entry.id);
    const numericId = numericIds.get(key);
    if (numericId !== undefined) entry.numericId = numericId;
    if (blocks && entry.kind === 'item' && numericId !== undefined)
      entry.isBlock = blocks.some(([from, to]) => numericId >= from && numericId <= to);
    if (withSubtypes && entry.kind === 'item') entry.hasSubtypes = withSubtypes.has(key);
  }
}
