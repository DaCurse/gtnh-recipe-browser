import type { DatasetState } from '../types';

interface VersionSize {
  /** What only this version uses. */
  ownBytes: number;
  storedOwnBytes: number;
  /** Shared data that this version needs and that isn't on this device yet. */
  missingSharedBytes: number;
  /** Stored shared data that goes away with this version, because no other one here uses it. */
  freedSharedBytes: number;
}

export interface VersionSizes {
  storedSharedBytes: number;
  /** Stored data that no version uses. */
  otherBytes: number;
  /** Hashes of what more than one version uses, on this device or not. */
  shared: ReadonlySet<string>;
  versions: Record<string, VersionSize>;
}

/**
 * Splits data into what several versions use and what one version uses. This follows from the
 * published versions, not from what is on the device, so downloads don't change the split.
 */
export function measureVersions(
  published: ReadonlyMap<string, ReadonlyArray<{ sha256: string; bytes: number }>>,
  records: readonly Pick<DatasetState, 'datasetId' | 'status' | 'assetHashes'>[],
  stored: ReadonlyMap<string, number>,
): VersionSizes {
  const used = new Map<string, Map<string, number>>();
  for (const [id, assets] of published)
    used.set(id, new Map(assets.map(({ sha256, bytes }) => [sha256, bytes])));
  const recordUses = new Map<string, number>();
  for (const { datasetId, status, assetHashes = [] } of records) {
    for (const hash of new Set(assetHashes)) recordUses.set(hash, (recordUses.get(hash) ?? 0) + 1);
    // A complete copy can be older than the published one.
    if (status === 'complete' || !used.has(datasetId))
      used.set(datasetId, new Map(assetHashes.map((hash) => [hash, stored.get(hash) ?? 0])));
  }
  const uses = new Map<string, number>();
  for (const assets of used.values())
    for (const hash of assets.keys()) uses.set(hash, (uses.get(hash) ?? 0) + 1);
  const shared = new Set([...uses].filter(([, count]) => count > 1).map(([hash]) => hash));

  const recorded = new Map(records.map((state) => [state.datasetId, new Set(state.assetHashes)]));
  const versions: Record<string, VersionSize> = {};
  for (const [id, assets] of used) {
    const size = { ownBytes: 0, storedOwnBytes: 0, missingSharedBytes: 0, freedSharedBytes: 0 };
    for (const [hash, bytes] of assets) {
      if (!shared.has(hash)) {
        size.ownBytes += bytes;
        if (stored.has(hash)) size.storedOwnBytes += bytes;
      } else if (!stored.has(hash)) size.missingSharedBytes += bytes;
      else if (recorded.get(id)?.has(hash) && recordUses.get(hash) === 1)
        size.freedSharedBytes += bytes;
    }
    versions[id] = size;
  }
  let storedSharedBytes = 0;
  let otherBytes = 0;
  for (const [hash, bytes] of stored) {
    if (shared.has(hash)) storedSharedBytes += bytes;
    else if (!uses.has(hash)) otherBytes += bytes;
  }
  return { storedSharedBytes, otherBytes, shared, versions };
}
