import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import { CURRENT_DATASET_CACHE_VERSION } from '../src/lib/dataset/datasetVersions';
import {
  confirmMove,
  confirmRenewal,
  noteOldData,
  savedRenewal,
  settleRenewal,
  shouldExplainMove,
} from '../src/lib/dataset/renewal';
import { cacheAsset, cacheMetadata } from '../src/lib/dataset/storage';
import type { DatasetState, DatasetVersion } from '../src/lib/types';

const stored = (gtnhVersion: string, state: Partial<DatasetState> = {}): DatasetState => ({
  datasetId: `${gtnhVersion}-v7-r0`,
  gtnhVersion,
  revision: '0',
  displayName: gtnhVersion,
  manifestUrl: '',
  cacheVersion: CURRENT_DATASET_CACHE_VERSION - 1,
  status: 'complete',
  storedBytes: 0,
  totalBytes: 0,
  active: false,
  assetHashes: [],
  updatedAt: 0,
  ...state,
});

const published = (gtnhVersion: string, revision: string): DatasetVersion => ({
  datasetId: `${gtnhVersion}-v7-r${revision}`,
  gtnhVersion,
  revision,
  packManifestUrl: '',
});

beforeEach(() => cacheMetadata('download-renewal', '', undefined));

it('has nothing to tell a visitor without old data', async () => {
  await noteOldData([], []);
  await noteOldData([stored('1.0', { cacheVersion: CURRENT_DATASET_CACHE_VERSION })], []);
  expect(await savedRenewal()).toBeUndefined();
});

it('tells a visitor who only browsed once, and downloads nothing', async () => {
  const browsed = [stored('1.0', { status: 'partial' }), stored('1.1', { status: 'catalog' })];
  await noteOldData(browsed, []);
  expect(await savedRenewal()).toEqual({ pending: [], notice: { versions: [], storedBytes: 0 } });

  await cacheMetadata('download-renewal', '', { pending: [] });
  await noteOldData(browsed, []);
  expect(await savedRenewal()).toEqual({ pending: [] });
});

it('remembers old downloads until they are replaced', async () => {
  await cacheAsset('shared', new Uint8Array(3));
  await cacheAsset('own', new Uint8Array(4));
  const old = [
    stored('1.2', { assetHashes: ['shared', 'own'] }),
    stored('1.3', { active: true, assetHashes: ['shared'] }),
    stored('1.4', { status: 'partial', assetHashes: ['own'] }),
  ];
  await noteOldData(old, []);
  // The open version comes first, and shared files count once.
  const pending = ['1.3', '1.2'];
  expect(await savedRenewal()).toEqual({ pending, notice: { versions: pending, storedBytes: 7 } });

  // A visitor who confirmed it is not told again when the replacement was interrupted.
  await cacheMetadata('download-renewal', '', { pending });
  await noteOldData(old, []);
  expect(await savedRenewal()).toEqual({ pending });

  await settleRenewal('1.3');
  expect(await savedRenewal()).toEqual({ pending: ['1.2'] });
});

it('explains the move of Machine Usages once, after the message about old data', async () => {
  expect(await shouldExplainMove()).toBe(false);
  await noteOldData([stored('1.0')], []);
  expect(await shouldExplainMove()).toBe(false);
  await confirmRenewal();
  expect(await shouldExplainMove()).toBe(true);
  await confirmMove();
  await settleRenewal('1.0');
  await noteOldData([stored('1.1')], []);
  await confirmRenewal();
  expect(await savedRenewal()).toMatchObject({ pending: ['1.1'] });
  expect(await shouldExplainMove()).toBe(false);
});

it('replaces downloads whose data was published again', async () => {
  const current = { cacheVersion: CURRENT_DATASET_CACHE_VERSION };
  await cacheAsset('own', new Uint8Array(4));
  const old = [
    stored('1.2', { ...current, assetHashes: ['own'] }),
    stored('1.3', { ...current, status: 'partial', active: true }),
    stored('1.4', current),
  ];
  const versions = [published('1.4', '0'), published('1.3', '1'), published('1.2', '1')];
  await noteOldData(old, versions);
  expect(await savedRenewal()).toMatchObject({
    pending: ['1.2'],
    notice: { versions: ['1.2'], storedBytes: 4, sameFormat: true },
  });
  // They came after the move of Machine Usages.
  await confirmRenewal();
  expect(await shouldExplainMove()).toBe(false);
});

it('says nothing of new data to a visitor who only browsed', async () => {
  const browsed = stored('1.0', { cacheVersion: CURRENT_DATASET_CACHE_VERSION, status: 'partial' });
  await noteOldData([browsed], [published('1.0', '1')]);
  expect(await savedRenewal()).toBeUndefined();
});

it('still explains the move to a visitor from before it when the data is replaced again', async () => {
  await noteOldData([stored('1.0')], []);
  await settleRenewal('1.0');
  await noteOldData(
    [stored('1.0', { cacheVersion: CURRENT_DATASET_CACHE_VERSION })],
    [published('1.0', '1')],
  );
  await confirmRenewal();
  expect(await shouldExplainMove()).toBe(true);
});

it('completes a download that got another part, without a word', async () => {
  const cacheVersion = CURRENT_DATASET_CACHE_VERSION;
  const downloads = [
    stored('1.0', { cacheVersion, manifestUrl: 'https://site/store/1.0.old.json' }),
    stored('1.1', { cacheVersion, manifestUrl: 'https://site/store/1.1.json' }),
    stored('1.2', {
      cacheVersion,
      manifestUrl: 'https://site/store/1.2.old.json',
      status: 'partial',
    }),
  ];
  const versions = ['1.0', '1.1', '1.2'].map((name) => ({
    ...published(name, '0'),
    packManifestUrl: `./store/${name}.json`,
  }));
  await noteOldData(downloads, versions);
  expect(await savedRenewal()).toEqual({ pending: ['1.0'], knowsMove: true });
  expect(await shouldExplainMove()).toBe(false);
});
