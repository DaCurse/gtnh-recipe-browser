import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { CURRENT_DATASET_CACHE_VERSION } from '../src/lib/dataset/datasetVersions';
import {
  noteOldDownloads,
  savedRenewal,
  saveRenewal,
  settleRenewal,
} from '../src/lib/dataset/renewal';
import { cacheAsset } from '../src/lib/dataset/storage';
import type { DatasetState } from '../src/lib/types';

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

it('remembers old downloads until they are replaced', async () => {
  await noteOldDownloads([
    stored('1.0', { cacheVersion: CURRENT_DATASET_CACHE_VERSION }),
    stored('1.1', { status: 'partial' }),
  ]);
  expect(await savedRenewal()).toBeUndefined();

  await cacheAsset('shared', new Uint8Array(3));
  await cacheAsset('own', new Uint8Array(4));
  const old = [
    stored('1.2', { assetHashes: ['shared', 'own'] }),
    stored('1.3', { active: true, assetHashes: ['shared'] }),
  ];
  await noteOldDownloads(old);
  // The open version comes first, and shared files count once.
  const pending = ['1.3', '1.2'];
  expect(await savedRenewal()).toEqual({ pending, notice: { versions: pending, storedBytes: 7 } });

  // A visitor who confirmed it is not told again when the replacement was interrupted.
  await saveRenewal({ pending });
  await noteOldDownloads(old);
  expect(await savedRenewal()).toEqual({ pending });

  await settleRenewal('1.3');
  expect(await savedRenewal()).toEqual({ pending: ['1.2'] });
});
