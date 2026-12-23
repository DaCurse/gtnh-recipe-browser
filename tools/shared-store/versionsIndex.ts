/** The version list of the app that reads the shared store. */
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MOVING_PART, type StoreVersion } from '../../src/lib/dataset/store/storeFormat';
import { StoreReader } from '../../src/lib/dataset/store/storeReader';
import type { VersionsIndex } from '../data-export/lib';
import { storedVersions, type StoredVersion } from './storeFiles';

function sizes(version: StoreVersion): { catalogBytes: number; offlineBytes: number } {
  const reader = new StoreReader(version, {
    read: () => Promise.reject(new Error('Not needed for sizes')),
    decompress: (frame) => frame,
  });
  const sum = (assets: Iterable<{ bytes: number }>) =>
    [...assets].reduce((total, { bytes }) => total + bytes, 0);
  const parts = ['start', 'order'].filter((key) => reader.has(key));
  const catalog = new Set(parts.flatMap((key) => reader.needed(key)));
  const offline = version.parts.filter(({ key }) => key !== MOVING_PART);
  return {
    catalogBytes: sum([...catalog].map(({ length }) => ({ bytes: length }))),
    offlineBytes: sum(offline.map(({ length }) => ({ bytes: length }))) + sum(version.sheets),
  };
}

/** The same versions and rollout as in `index`, read from the store. */
export function storeIndex(index: VersionsIndex, stored: readonly StoredVersion[]): VersionsIndex {
  return {
    ...index,
    versions: index.versions.map((entry) => {
      const found = stored.find(({ version }) => version.manifest.datasetId === entry.datasetId);
      if (!found) throw new Error(`The store has no ${entry.datasetId}`);
      return { ...entry, packManifestUrl: `./store/${found.name}`, ...sizes(found.version) };
    }),
  };
}

export async function writeStoreIndex(publicRoot: string): Promise<void> {
  const index = JSON.parse(
    await readFile(join(publicRoot, 'versions-v7.json'), 'utf8'),
  ) as VersionsIndex;
  const next = storeIndex(index, await storedVersions(join(publicRoot, 'store')));
  const path = join(publicRoot, 'versions-v8.json');
  await writeFile(`${path}.tmp`, `${JSON.stringify(next, null, 2)}\n`);
  await rename(`${path}.tmp`, path);
}
