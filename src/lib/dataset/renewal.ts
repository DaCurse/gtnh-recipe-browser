import { isLegacyDatasetState, isOutdatedDatasetState } from './datasetVersions';
import { cachedAssetSizes, getCachedMetadata, updateMetadata } from './storage';
import type { DatasetState, DatasetVersion } from '../types';

/** Outdated data that is deleted. Complete downloads are replaced with new ones. */
export interface Renewal {
  /** GTNH versions that are still to be downloaded again. */
  pending: string[];
  /** What the visitor is told until they confirm it. Without versions, they only browsed. */
  notice?: {
    versions: string[];
    storedBytes: number;
    /** The format is the same, so only the data is new. */
    sameFormat?: boolean;
  };
  /** They confirmed that Machine Usages is part of Usages. */
  knowsMove?: boolean;
}

const KEY = 'download-renewal';

export async function savedRenewal(): Promise<Renewal | undefined> {
  return (await getCachedMetadata<Renewal>(KEY))?.value;
}

/** Changes what is saved, if anything is. */
function changeRenewal(change: (saved: Renewal) => Renewal): Promise<void> {
  return updateMetadata<Renewal>(KEY, (saved) => saved && change(saved));
}

/** The visitor confirmed what they were told about their old data. */
export function confirmRenewal(): Promise<void> {
  return changeRenewal((saved) => ({ ...saved, notice: undefined }));
}

/** Only visitors from before the move have old data. One message shows at a time. */
export async function shouldExplainMove(): Promise<boolean> {
  const saved = await savedRenewal();
  return saved !== undefined && !saved.notice && !saved.knowsMove;
}

export function confirmMove(): Promise<void> {
  return changeRenewal((saved) => ({ ...saved, knowsMove: true }));
}

/** A version that was downloaded again, or that the visitor doesn't want anymore. */
export function settleRenewal(gtnhVersion: string): Promise<void> {
  return changeRenewal((saved) =>
    saved.pending.includes(gtnhVersion)
      ? { ...saved, pending: saved.pending.filter((name) => name !== gtnhVersion) }
      : saved,
  );
}

const fileName = (url: string) => url.slice(url.lastIndexOf('/') + 1);

/**
 * Completes downloads of versions that got another part since. All that they have stays, and the
 * rest is small, so there is nothing to tell the visitor.
 */
async function noteGrownData(
  stored: readonly DatasetState[],
  published: readonly DatasetVersion[],
): Promise<void> {
  const grown = stored.filter(
    (state) =>
      state.status === 'complete' &&
      !isLegacyDatasetState(state) &&
      published.some(
        ({ datasetId, packManifestUrl }) =>
          datasetId === state.datasetId &&
          fileName(packManifestUrl) !== fileName(state.manifestUrl),
      ),
  );
  if (!grown.length) return;
  const versions = grown.map((state) => state.gtnhVersion);
  await updateMetadata<Renewal>(KEY, (saved = { pending: [], knowsMove: true }) => ({
    ...saved,
    pending: [...new Set([...saved.pending, ...versions])],
  }));
}

/**
 * Remembers what to tell the visitor about their old data and which downloads to replace,
 * before opening a version overwrites the records.
 */
export async function noteOldData(
  stored: readonly DatasetState[],
  published: readonly DatasetVersion[],
): Promise<void> {
  await noteGrownData(stored, published);
  const old = stored.filter((state) => isOutdatedDatasetState(state, published));
  const sameFormat = !old.some(isLegacyDatasetState);
  const downloads = old
    .filter((state) => state.status === 'complete')
    .sort((left, right) => Number(right.active) - Number(left.active));
  // Whoever only browsed notices nothing of new data in the same format.
  if (!old.length || (sameFormat && !downloads.length)) return;
  const versions = downloads.map((state) => state.gtnhVersion);
  const isNoted = (saved?: Renewal) =>
    saved !== undefined && versions.every((version) => saved.pending.includes(version));
  if (isNoted(await savedRenewal())) return;
  const sizes = await cachedAssetSizes();
  const hashes = new Set(downloads.flatMap((state) => state.assetHashes ?? []));
  const notice = {
    versions,
    storedBytes: [...hashes].reduce((sum, hash) => sum + (sizes.get(hash) ?? 0), 0),
    ...(sameFormat && { sameFormat }),
  };
  // Another tab can have noted the same meanwhile.
  await updateMetadata<Renewal>(KEY, (earlier) =>
    isNoted(earlier)
      ? earlier
      : {
          ...(earlier ?? (sameFormat && { knowsMove: true })),
          pending: [...new Set([...versions, ...(earlier?.pending ?? [])])],
          notice,
        },
  );
}
