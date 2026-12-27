/** The version list of the app. It names the published versions of the store. */
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MOVING_PART, type StoreVersion } from '../../src/lib/dataset/store/storeFormat';
import { StoreReader } from '../../src/lib/dataset/store/storeReader';
import { compareGtnhVersions } from '../../src/lib/dataset/datasetVersions';
import { withPublishedVersion, type VersionsIndex } from '../data-export/lib';
import type { StoredVersion } from './storeFiles';

const indexPath = (publicRoot: string) => join(publicRoot, 'versions-v8.json');

export async function readVersionsIndex(publicRoot: string): Promise<VersionsIndex> {
  return JSON.parse(await readFile(indexPath(publicRoot), 'utf8')) as VersionsIndex;
}

export async function writeVersionsIndex(publicRoot: string, index: VersionsIndex): Promise<void> {
  const path = indexPath(publicRoot);
  await writeFile(`${path}.tmp`, `${JSON.stringify(index, null, 2)}\n`);
  await rename(`${path}.tmp`, path);
}

export function sizes(version: StoreVersion): { catalogBytes: number; offlineBytes: number } {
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

/** Versions in the store that the list does not name, oldest release first. */
export function stagedVersions(
  index: VersionsIndex,
  stored: readonly StoredVersion[],
): StoredVersion[] {
  const published = new Set(index.versions.map(({ datasetId }) => datasetId));
  return stored
    .filter(({ version }) => !published.has(version.manifest.datasetId))
    .sort((left, right) =>
      compareGtnhVersions(left.version.manifest.gtnhVersion, right.version.manifest.gtnhVersion),
    );
}

/** The list once a stored version is public. It replaces the one of the same GTNH version. */
export function withActivated(
  index: VersionsIndex,
  { name, version }: StoredVersion,
  rolloutEpoch?: number,
): VersionsIndex {
  const now = new Date().toISOString();
  const { datasetId, gtnhVersion, revision } = version.manifest;
  return withPublishedVersion(
    index,
    {
      datasetId,
      gtnhVersion,
      revision,
      publishedAt: now,
      packManifestUrl: `./store/${name}`,
      ...sizes(version),
    },
    now,
    rolloutEpoch,
  );
}
