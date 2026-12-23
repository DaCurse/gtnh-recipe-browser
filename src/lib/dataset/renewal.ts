import { isLegacyDatasetState } from './datasetVersions';
import { cacheMetadata, cachedAssetSizes, getCachedMetadata } from './storage';
import type { DatasetState } from '../types';

/** Downloads in an older format that are replaced with new ones. */
export interface Renewal {
  /** GTNH versions that are still to be downloaded again. */
  pending: string[];
  /** What the visitor is told until they confirm it. */
  notice?: { versions: string[]; storedBytes: number };
}

const KEY = 'download-renewal';

export async function savedRenewal(): Promise<Renewal | undefined> {
  return (await getCachedMetadata<Renewal>(KEY))?.value;
}

export function saveRenewal(renewal: Renewal): Promise<void> {
  return cacheMetadata(KEY, '', renewal);
}

/** A version that was downloaded again, or that the visitor doesn't want anymore. */
export async function settleRenewal(gtnhVersion: string): Promise<void> {
  const saved = await savedRenewal();
  if (saved?.pending.includes(gtnhVersion))
    await saveRenewal({
      ...saved,
      pending: saved.pending.filter((name) => name !== gtnhVersion),
    });
}

/** Remembers which old downloads to replace, before opening a version overwrites their records. */
export async function noteOldDownloads(stored: readonly DatasetState[]): Promise<void> {
  const old = stored
    .filter((state) => isLegacyDatasetState(state) && state.status === 'complete')
    .sort((left, right) => Number(right.active) - Number(left.active));
  if (!old.length) return;
  const earlier = await savedRenewal();
  const versions = old.map((state) => state.gtnhVersion);
  if (versions.every((version) => earlier?.pending.includes(version))) return;
  const sizes = await cachedAssetSizes();
  const hashes = new Set(old.flatMap((state) => state.assetHashes ?? []));
  await saveRenewal({
    pending: [...new Set([...versions, ...(earlier?.pending ?? [])])],
    notice: {
      versions,
      storedBytes: [...hashes].reduce((sum, hash) => sum + (sizes.get(hash) ?? 0), 0),
    },
  });
}
