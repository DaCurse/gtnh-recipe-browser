import type { VersionsIndex } from './datasetSchema';
import type { DatasetState, DatasetVersion, ManagedDataset } from '../types';

/** Rows of datasets in the shared store. */
export const CURRENT_DATASET_CACHE_VERSION = 4;
/** Rows of older formats. The app deletes them. */
export function isLegacyDatasetState(state: Pick<DatasetState, 'cacheVersion'>): boolean {
  return state.cacheVersion !== CURRENT_DATASET_CACHE_VERSION;
}

type DatasetName = Pick<DatasetVersion, 'datasetId' | 'gtnhVersion'>;

/** The published dataset of the same GTNH version, if it isn't this one. */
export function replacementFor<T extends DatasetName>(
  published: readonly T[],
  { datasetId, gtnhVersion }: DatasetName,
): T | undefined {
  const current = published.find((version) => version.gtnhVersion === gtnhVersion);
  return current?.datasetId === datasetId ? undefined : current;
}

/** Rows of an older format, and rows whose GTNH version was published again since. */
export function isOutdatedDatasetState(
  state: DatasetName & Pick<DatasetState, 'cacheVersion'>,
  published: readonly DatasetName[],
): boolean {
  return isLegacyDatasetState(state) || replacementFor(published, state) !== undefined;
}

/** Preserve active ownership when a semantic version is replaced by a new dataset ID. */
export function replacementDatasetActive(
  previous: Pick<DatasetState, 'active'> | undefined,
  legacyStates: readonly Pick<DatasetState, 'active'>[],
  installed: readonly Pick<DatasetState, 'active'>[],
): boolean {
  return (
    previous?.active ??
    (legacyStates.some((state) => state.active) || installed.every((state) => !state.active))
  );
}

/** The GTNH version in an address, which names a dataset or just the version. */
const linkedGtnhVersion = (requested: string) =>
  /^(.+)-v\d+-r[0-9a-f]+$/.exec(requested)?.[1] ?? requested;

/** The address names a version that isn't published. */
export class UnpublishedVersionError extends Error {
  /** Unknown when the address holds something else. */
  readonly gtnhVersion?: string;

  constructor(
    requested: string,
    readonly latest: DatasetVersion,
  ) {
    super('No published GTNH datasets match the link');
    this.name = 'UnpublishedVersionError';
    const version = linkedGtnhVersion(requested);
    if (/^\d+(?:\.\d+)+(?:-[\w-]+)?$/.test(version)) this.gtnhVersion = version;
  }
}

export function latestVersion(available: readonly DatasetVersion[]): DatasetVersion | undefined {
  return [...available]
    .sort((left, right) => compareGtnhVersions(left.gtnhVersion, right.gtnhVersion))
    .at(-1);
}

/** Resolve legacy links and cache rows before choosing a manifest. */
export function preferredDatasetId(
  available: readonly DatasetVersion[],
  stored: readonly DatasetState[],
  requested?: string,
): string | undefined {
  if (requested && available.some((version) => version.datasetId === requested)) return requested;
  const active = stored.find((state) => state.active);
  const source = requested
    ? (stored.find((state) => state.datasetId === requested) ??
      stored.find((state) => state.gtnhVersion === requested && !isLegacyDatasetState(state)))
    : active;
  const semanticVersion = source?.gtnhVersion ?? (requested && linkedGtnhVersion(requested));
  const replacement = available.find((version) => version.gtnhVersion === semanticVersion);
  if (replacement) return replacement.datasetId;
  if (source && !isLegacyDatasetState(source) && !source.datasetId.includes('-v6-'))
    return source.datasetId;
  // Unsupported explicit links fail without fetching an obsolete manifest.
  if (requested) return undefined;
  return available[0]?.datasetId;
}

/** A URL repeating the saved selection is startup state, not a deliberate version override. */
export function startupDatasetSelection(
  index: VersionsIndex,
  stored: readonly DatasetState[],
  requested: string | undefined,
  appliedEpoch: number | undefined,
): { datasetId?: string; rolloutEpoch?: number } {
  const policy = index.rollout;
  const pending =
    policy &&
    Number.isSafeInteger(policy.epoch) &&
    policy.epoch > 0 &&
    policy.epoch > (appliedEpoch ?? 0) &&
    index.versions.some((version) => version.datasetId === policy.targetDatasetId);
  const active = stored.find((state) => state.active);
  const explicit = requested && requested !== active?.datasetId;
  return {
    datasetId:
      pending && !explicit
        ? policy.targetDatasetId
        : preferredDatasetId(index.versions, stored, requested),
    // Successful explicit startup choices also acknowledge the epoch, preserving that choice.
    rolloutEpoch: pending ? policy.epoch : undefined,
  };
}

export function reconcileDatasetVersions(
  available: readonly DatasetVersion[],
  stored: readonly DatasetState[],
): ManagedDataset[] {
  const publishedIds = new Set(available.map((version) => version.datasetId));
  const versions = new Map(available.map((version) => [version.datasetId, version]));

  for (const state of stored) {
    if (!versions.has(state.datasetId)) {
      versions.set(state.datasetId, {
        datasetId: state.datasetId,
        gtnhVersion: state.gtnhVersion,
        revision: state.revision,
        packManifestUrl: state.manifestUrl,
        offlineBytes: state.totalBytes,
      });
    }
  }

  const active = stored.find((state) => state.active);
  const publishedReplacement = active && replacementFor(available, active);

  return [...versions.values()].map((version): ManagedDataset => {
    const state = stored.find((record) => record.datasetId === version.datasetId);
    return {
      version,
      state,
      stale: Boolean(state && !publishedIds.has(version.datasetId)),
      newRevisionAvailable: publishedReplacement?.datasetId === version.datasetId,
    };
  });
}

/** Order GTNH versions by age; a beta or release candidate comes before its release. */
export function compareGtnhVersions(left: string, right: string): number {
  const release = (version: string) => version.split('-', 1)[0]!;
  const numeric = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
  return (
    numeric(release(left), release(right)) ||
    Number(!left.includes('-')) - Number(!right.includes('-')) ||
    numeric(left, right)
  );
}

/** The latest GTNH version, unless the player has seen it or a later one in the version window. */
export function unseenGtnhVersion(
  available: readonly DatasetVersion[],
  seen: string | undefined,
): string | undefined {
  const latest = latestVersion(available)?.gtnhVersion;
  return latest && (!seen || compareGtnhVersions(latest, seen) > 0) ? latest : undefined;
}

export function hasRevisionUpdate(
  available: readonly DatasetVersion[],
  stored: readonly DatasetState[],
  datasetId?: string,
): boolean {
  if (!datasetId) return false;
  const current = stored.find((state) => state.datasetId === datasetId);
  return Boolean(current && replacementFor(available, current));
}
