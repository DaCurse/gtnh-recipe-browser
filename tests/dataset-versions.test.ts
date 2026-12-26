import { describe, expect, it } from 'vitest';
import {
  compareGtnhVersions,
  unseenGtnhVersion,
  hasRevisionUpdate,
  CURRENT_DATASET_CACHE_VERSION,
  isLegacyDatasetState,
  isOutdatedDatasetState,
  preferredDatasetId,
  startupDatasetSelection,
  replacementDatasetActive,
  reconcileDatasetVersions,
  UnpublishedVersionError,
} from '../src/lib/dataset/datasetVersions';
import type { DatasetState, DatasetVersion } from '../src/lib/types';

function version(datasetId: string, gtnhVersion = '2.9.0-beta-2'): DatasetVersion {
  return {
    datasetId,
    gtnhVersion,
    revision: datasetId.split('-r').at(-1) ?? datasetId,
    packManifestUrl: `./data/${datasetId}/pack-manifest.json`,
  };
}

function stored(datasetId: string, active = false): DatasetState {
  const published = version(datasetId);
  return {
    ...published,
    displayName: published.gtnhVersion,
    manifestUrl: published.packManifestUrl,
    cacheVersion: CURRENT_DATASET_CACHE_VERSION,
    status: 'complete',
    storedBytes: 100,
    totalBytes: 100,
    active,
    assetHashes: [],
    updatedAt: 1,
  };
}

describe('new GTNH versions', () => {
  const releases = ['2.9.1', '2.9.0-RC-2', '2.10.0', '2.9.0', '2.9.0-beta-3', '2.9.0-RC-10'];

  it('orders betas and release candidates before their release', () => {
    expect([...releases].sort(compareGtnhVersions)).toEqual([
      '2.9.0-beta-3',
      '2.9.0-RC-2',
      '2.9.0-RC-10',
      '2.9.0',
      '2.9.1',
      '2.10.0',
    ]);
  });

  it('announces the latest version until it was seen, wherever the index lists it', () => {
    const available = releases.map((name) => version(name, name));
    expect(unseenGtnhVersion(available, undefined)).toBe('2.10.0');
    expect(unseenGtnhVersion(available, '2.9.1')).toBe('2.10.0');
    expect(unseenGtnhVersion(available, '2.10.0')).toBeUndefined();
    // A page that still has an older version list.
    expect(unseenGtnhVersion(available, '2.10.1')).toBeUndefined();
    expect(unseenGtnhVersion([], undefined)).toBeUndefined();
  });
});

describe('dataset revision availability', () => {
  it('opens a superseded v7 link for a published GTNH version on a fresh browser', () => {
    const current = version('2.9.0-v7-rae28c145974d', '2.9.0');
    expect(preferredDatasetId([current], [], '2.9.0-v7-r9ec25114d4a7')).toBe(current.datasetId);
    expect(preferredDatasetId([current], [], '2.8.0-v7-r123456789abc')).toBeUndefined();
    const other = version('2.8.0-v7-r123456789abc', '2.8.0');
    expect(preferredDatasetId([current, other], [], '2.8.0-v7-r6d351536')).toBe(other.datasetId);
  });

  it('opens a link that names just the GTNH version', () => {
    const latest = version('2.9.3-v7-r111111111111', '2.9.3');
    const old = version('2.8.0-v7-r222222222222', '2.8.0');
    const published = [latest, old];
    expect(preferredDatasetId(published, [], '2.8.0')).toBe(old.datasetId);
    expect(preferredDatasetId(published, [], '2.8')).toBeUndefined();
    // A version that was withdrawn still opens from this device.
    const withdrawn = { ...stored('2.7.0-v7-r333333333333'), gtnhVersion: '2.7.0' };
    expect(preferredDatasetId(published, [withdrawn], '2.7.0')).toBe(withdrawn.datasetId);
    expect(
      preferredDatasetId(published, [{ ...withdrawn, cacheVersion: undefined }], '2.7.0'),
    ).toBeUndefined();
    // The app never writes a plain version, so it is a choice that a rollout respects.
    const active = { ...stored(old.datasetId, true), gtnhVersion: '2.8.0' };
    const index = {
      schemaVersion: 1,
      versions: published,
      rollout: { epoch: 2, targetDatasetId: latest.datasetId },
    };
    expect(startupDatasetSelection(index, [active], '2.8.0', 1).datasetId).toBe(old.datasetId);
  });

  it('names the version of a link that is not published', () => {
    const latest = version('2.9.3-v7-r111111111111', '2.9.3');
    const named = (requested: string) => new UnpublishedVersionError(requested, latest).gtnhVersion;
    expect(named('2.7.4')).toBe('2.7.4');
    expect(named('2.9.0-beta-2-v6-rfd81b2eed8b0')).toBe('2.9.0-beta-2');
    expect(named('<b>free money</b>')).toBeUndefined();
  });

  it('transfers active state when a semantic version gets a new dataset ID', () => {
    expect(replacementDatasetActive(undefined, [{ active: true }], [{ active: true }])).toBe(true);
    expect(replacementDatasetActive(undefined, [{ active: false }], [{ active: false }])).toBe(
      true,
    );
    expect(replacementDatasetActive(undefined, [{ active: false }], [{ active: true }])).toBe(
      false,
    );
    expect(
      replacementDatasetActive({ active: false }, [{ active: true }], [{ active: true }]),
    ).toBe(false);
  });

  it('detects legacy cache rows generically, regardless of their old pack format', () => {
    const current = stored('current', true);
    const missingMarker = { ...stored('old-missing-marker'), cacheVersion: undefined };
    const oldCacheVersion = {
      ...stored('old-cache-version'),
      cacheVersion: CURRENT_DATASET_CACHE_VERSION - 1,
    };

    expect(isLegacyDatasetState(current)).toBe(false);
    expect(isLegacyDatasetState(missingMarker)).toBe(true);
    expect(isLegacyDatasetState(oldCacheVersion)).toBe(true);
  });

  it('calls data outdated when its format is old or its version was published again', () => {
    const current = stored('current');
    const outdated = (state: DatasetState, ...published: DatasetVersion[]) =>
      isOutdatedDatasetState(state, published);

    expect(outdated(current, version('current'))).toBe(false);
    expect(outdated(current, version('newer'))).toBe(true);
    expect(outdated(current, version('other', '2.9.0'))).toBe(false);
    expect(outdated({ ...current, cacheVersion: undefined }, version('current'))).toBe(true);
  });

  it('automatically selects the published replacement for a stale active revision', () => {
    const oldDataset = stored('2.9.0-beta-2-rold', true);
    const latest = version('2.9.0-beta-2-rnew');

    expect(preferredDatasetId([latest], [oldDataset])).toBe(latest.datasetId);
  });

  it('updates stale explicit links to the published replacement', () => {
    const oldDataset = stored('2.9.0-beta-2-rold', true);
    const latest = version('2.9.0-beta-2-rnew');

    expect(preferredDatasetId([latest], [oldDataset], oldDataset.datasetId)).toBe(latest.datasetId);
    expect(preferredDatasetId([latest], [oldDataset], latest.datasetId)).toBe(latest.datasetId);
  });

  it('marks a locally retained revision as stale and its replacement as new', () => {
    const oldDataset = stored('2.9.0-beta-2-rold', true);
    const latest = version('2.9.0-beta-2-rnew');
    const managed = reconcileDatasetVersions([latest], [oldDataset]);

    expect(managed).toHaveLength(2);
    expect(managed.find(({ version }) => version.datasetId === oldDataset.datasetId)).toMatchObject(
      { stale: true, newRevisionAvailable: false },
    );
    expect(managed.find(({ version }) => version.datasetId === latest.datasetId)).toMatchObject({
      stale: false,
      newRevisionAvailable: true,
    });
    expect(hasRevisionUpdate([latest], [oldDataset], oldDataset.datasetId)).toBe(true);
  });

  it('does not flag another GTNH release as a revision update', () => {
    const current = stored('2.8.0-rold', true);
    current.gtnhVersion = '2.8.0';
    const nextRelease = version('2.9.0-beta-2-rnew');

    expect(hasRevisionUpdate([nextRelease], [current], current.datasetId)).toBe(false);
  });

  it('does not show attention state after switching to the published revision', () => {
    const oldDataset = stored('2.9.0-beta-2-rold');
    const latestState = stored('2.9.0-beta-2-rnew', true);
    const latest = version(latestState.datasetId);
    const stillPublishedOldRevision = version(oldDataset.datasetId);
    const managed = reconcileDatasetVersions(
      [latest, stillPublishedOldRevision],
      [oldDataset, latestState],
    );

    expect(managed.find(({ version }) => version.datasetId === latest.datasetId)).toMatchObject({
      stale: false,
      newRevisionAvailable: false,
    });
    expect(
      hasRevisionUpdate(
        [latest, stillPublishedOldRevision],
        [oldDataset, latestState],
        latest.datasetId,
      ),
    ).toBe(false);
  });
});

describe('startup rollout', () => {
  const beta = version('2.9.0-beta-3-v7-current', '2.9.0-beta-3');
  const rc = version('2.9.0-RC-1-v7-current', '2.9.0-RC-1');
  const active = { ...stored(beta.datasetId, true), gtnhVersion: beta.gtnhVersion };
  const index = {
    schemaVersion: 1,
    versions: [rc, beta],
    rollout: { epoch: 2, targetDatasetId: rc.datasetId },
  };

  it('migrates saved active URLs once and preserves later manual choices', () => {
    expect(startupDatasetSelection(index, [active], beta.datasetId, 1)).toEqual({
      datasetId: rc.datasetId,
      rolloutEpoch: 2,
    });
    expect(startupDatasetSelection(index, [active], beta.datasetId, 2)).toEqual({
      datasetId: beta.datasetId,
      rolloutEpoch: undefined,
    });
    expect(startupDatasetSelection(index, [active], undefined, undefined).datasetId).toBe(
      rc.datasetId,
    );
  });

  it('honors another explicit link and acknowledges its choice only after success', () => {
    const old = version('old', '2.8.0');
    expect(
      startupDatasetSelection({ ...index, versions: [rc, beta, old] }, [active], old.datasetId, 1),
    ).toEqual({ datasetId: old.datasetId, rolloutEpoch: 2 });
    expect(startupDatasetSelection(index, [active], beta.datasetId, 1).rolloutEpoch).toBe(2);
  });

  it('maps frozen bookmarks without installed rows and never selects legacy manifests', () => {
    expect(preferredDatasetId([beta], [], '2.9.0-beta-3-v6-rd5d4ec826817')).toBe(beta.datasetId);
    const legacy = { ...active, cacheVersion: 2, datasetId: 'unknown-v6-row' };
    expect(preferredDatasetId([rc], [legacy])).toBe(rc.datasetId);
    expect(preferredDatasetId([rc], [legacy], legacy.datasetId)).toBeUndefined();
  });

  it('ignores invalid or unpublished rollout targets', () => {
    expect(
      startupDatasetSelection(
        { ...index, rollout: { epoch: 3, targetDatasetId: 'missing' } },
        [active],
        undefined,
        1,
      ),
    ).toEqual({ datasetId: beta.datasetId, rolloutEpoch: undefined });
  });
});
