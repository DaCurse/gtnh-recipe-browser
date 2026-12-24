import { isLegacyDatasetState } from './datasetVersions';
import { cacheMetadata, cachedAssetSizes, getCachedMetadata } from './storage';
import type { DatasetState } from '../types';

/** Data in an older format that is deleted. Complete downloads are replaced with new ones. */
export interface Renewal {
  /** GTNH versions that are still to be downloaded again. */
  pending: string[];
  /** What the visitor is told until they confirm it. Without versions, they only browsed. */
  notice?: { versions: string[]; storedBytes: number };
  /** They confirmed that Machine Usages is part of Usages. */
  knowsMove?: boolean;
}

const KEY = 'download-renewal';

export async function savedRenewal(): Promise<Renewal | undefined> {
  return (await getCachedMetadata<Renewal>(KEY))?.value;
}

export function saveRenewal(renewal: Renewal): Promise<void> {
  return cacheMetadata(KEY, '', renewal);
}

/** The visitor confirmed what they were told about their old data. */
export async function confirmRenewal(): Promise<void> {
  const saved = await savedRenewal();
  if (saved) await saveRenewal({ ...saved, notice: undefined });
}

/** Only visitors from before the move have old data. One message shows at a time. */
export async function shouldExplainMove(): Promise<boolean> {
  const saved = await savedRenewal();
  return saved !== undefined && !saved.notice && !saved.knowsMove;
}

export async function confirmMove(): Promise<void> {
  const saved = await savedRenewal();
  if (saved) await saveRenewal({ ...saved, knowsMove: true });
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

/**
 * Remembers what to tell the visitor about their old data and which downloads to replace,
 * before opening a version overwrites the records.
 */
export async function noteOldData(stored: readonly DatasetState[]): Promise<void> {
  const old = stored.filter(isLegacyDatasetState);
  if (!old.length) return;
  const downloads = old
    .filter((state) => state.status === 'complete')
    .sort((left, right) => Number(right.active) - Number(left.active));
  const earlier = await savedRenewal();
  const versions = downloads.map((state) => state.gtnhVersion);
  if (earlier && versions.every((version) => earlier.pending.includes(version))) return;
  const sizes = await cachedAssetSizes();
  const hashes = new Set(downloads.flatMap((state) => state.assetHashes ?? []));
  await saveRenewal({
    ...earlier,
    pending: [...new Set([...versions, ...(earlier?.pending ?? [])])],
    notice: {
      versions,
      storedBytes: [...hashes].reduce((sum, hash) => sum + (sizes.get(hash) ?? 0), 0),
    },
  });
}
