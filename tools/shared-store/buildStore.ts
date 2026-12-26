/** Adds finished packs to a store, one at a time or as a whole new store. */
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { verifyPack } from '../pack-builder/verifier';
import { addVersion } from './addVersion';
import { PackDataset } from './packDataset';
import { removeVersions, storedVersions, type StoredVersion } from './storeFiles';
import { verifyVersion } from './verify';

/** Adds a pack and proves that the store returns exactly its data. */
export async function addPack(store: string, packDirectory: string): Promise<StoredVersion> {
  await verifyPack({ packDirectory });
  const pack = await PackDataset.open(packDirectory);
  const { datasetId } = pack.manifest;
  const known = (await storedVersions(store)).some(
    ({ version }) => version.manifest.datasetId === datasetId,
  );
  const stored = await addVersion(pack, store);
  try {
    await verifyVersion(store, pack);
  } catch (error) {
    // Nothing may build on a version that differs from its pack.
    if (!known) await removeVersions(store, ({ manifest }) => manifest.datasetId === datasetId);
    throw error;
  }
  return stored;
}

/** Builds a store from nothing but these packs, in this order. */
export async function buildStore<Pack>(
  store: string,
  packs: readonly Pack[],
  add: (store: string, pack: Pack) => Promise<StoredVersion>,
): Promise<StoredVersion[]> {
  await rm(store, { recursive: true, force: true });
  await mkdir(join(store, 'icons'), { recursive: true });
  for (const pack of packs) await add(store, pack);
  return storedVersions(store);
}
