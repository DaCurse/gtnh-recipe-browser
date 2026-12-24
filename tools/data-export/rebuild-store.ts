/** Builds the store again from the last export of every version, without data of older ones. */
import { existsSync } from 'node:fs';
import { readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { compareGtnhVersions } from '../../src/lib/dataset/datasetVersions';
import { buildBlockColors } from '../block-colors';
import { addPack, buildStore } from '../shared-store/buildStore';
import { storedVersions, type StoredVersion } from '../shared-store/storeFiles';
import {
  readVersionsIndex,
  stagedVersions,
  withActivated,
  writeVersionsIndex,
} from '../shared-store/versionsIndex';
import { nextRolloutEpoch, type VersionsIndex } from './lib';

/** The parts of an export's report that decide whether its dataset may become public. */
interface ExportResult {
  status: 'complete' | 'failed';
  datasetId?: string;
  /** The pages were compared with the game's. */
  compared?: boolean;
  tabsToReview: string[];
}

/** Why the last export of a version can't become public, if it can't. */
export function exportProblem(
  packId: string,
  publicId: string,
  report: ExportResult | undefined,
): string | undefined {
  if (packId === publicId) return undefined;
  if (report?.status !== 'complete' || report.datasetId !== packId)
    return 'its last export is not finished';
  if (!report.compared) return 'its pages were not compared with the game';
  if (report.tabsToReview.length) return `tabs to review: ${report.tabsToReview.join(', ')}`;
  return undefined;
}

/**
 * Versions with the data that is already public, but in other files. The app
 * recognizes new data by its dataset ID, so it would lose their downloads.
 */
export function movedVersions(index: VersionsIndex, stored: readonly StoredVersion[]): string[] {
  return stored
    .filter(({ name, version }) =>
      index.versions.some(
        ({ datasetId, packManifestUrl }) =>
          datasetId === version.manifest.datasetId && packManifestUrl !== `./store/${name}`,
      ),
    )
    .map(({ version }) => version.manifest.gtnhVersion);
}

async function megabytes(directory: string): Promise<string> {
  let bytes = 0;
  for (const entry of await readdir(directory, { recursive: true, withFileTypes: true }))
    if (entry.isFile()) bytes += (await stat(join(entry.parentPath, entry.name))).size;
  return `${(bytes / 1e6).toFixed(0)} MB`;
}

const readJson = async <T>(path: string) => JSON.parse(await readFile(path, 'utf8')) as T;

export async function rebuildStore(options: {
  root: string;
  activate: boolean;
  log: (message: string) => void;
  questbook: (version: string, runDirectory: string, datasetId: string) => Promise<void>;
}): Promise<void> {
  const { root, activate, log } = options;
  const publicRoot = join(root, 'public');
  const store = join(publicRoot, 'store');
  const rebuilt = join(root, '.export-work/rebuilt-store');
  const runDirectory = (version: string) => join(root, '.export-work/runs', version);

  const releases = await readJson<object>(join(root, 'tools/data-export/releases.json'));
  const index = await readVersionsIndex(publicRoot);
  const stored = await storedVersions(store);
  const unpublished = stagedVersions(index, stored)
    .map(({ version }) => version.manifest.gtnhVersion)
    .filter((name) => index.versions.every(({ gtnhVersion }) => gtnhVersion !== name));
  if (unpublished.length)
    throw new Error(
      `Make ${unpublished.join(', ')} public first; a rebuild has public versions only`,
    );

  // Versions from before the export command keep their files. The newest comes
  // first, because it is the one most visitors read.
  const copied = stored.filter(({ version }) =>
    index.versions.some(
      ({ datasetId, gtnhVersion }) =>
        datasetId === version.manifest.datasetId && !(gtnhVersion in releases),
    ),
  );
  const exported = index.versions
    .filter(({ gtnhVersion }) => gtnhVersion in releases)
    .sort((left, right) => compareGtnhVersions(right.gtnhVersion, left.gtnhVersion));
  const problems: string[] = [];
  for (const { gtnhVersion, datasetId } of exported) {
    const manifest = join(runDirectory(gtnhVersion), 'pack/pack-manifest.json');
    const report = join(runDirectory(gtnhVersion), 'report.json');
    const problem = existsSync(manifest)
      ? exportProblem(
          (await readJson<{ datasetId: string }>(manifest)).datasetId,
          datasetId,
          existsSync(report) ? await readJson<ExportResult>(report) : undefined,
        )
      : 'it has no export';
    if (problem) problems.push(`${gtnhVersion}: ${problem}`);
  }
  if (problems.length)
    throw new Error(`Run npm run export -- <version> for these first.\n${problems.join('\n')}`);

  const versions = await buildStore(
    rebuilt,
    { from: store, versions: copied },
    exported.map(({ gtnhVersion }) => gtnhVersion),
    async (directory, version) => {
      log(`${version}: adding it and comparing it with its export`);
      return addPack(directory, join(runDirectory(version), 'pack'));
    },
  );
  log(`Rebuilt: ${await megabytes(rebuilt)}. Now: ${await megabytes(store)}`);

  const urls = new Set(versions.map(({ name }) => `./store/${name}`));
  if (index.versions.every(({ packManifestUrl }) => urls.has(packManifestUrl))) {
    await rm(rebuilt, { recursive: true, maxRetries: 10, retryDelay: 500 });
    log('The public store is already exactly this one.');
    return;
  }
  const moved = movedVersions(index, versions);
  if (moved.length)
    throw new Error(
      `${moved.join(', ')} would move to new files without new data, and visitors would lose ` +
        `their downloads. Export them again first: npm run export -- <version> --fresh game`,
    );
  if (!activate) {
    log('It is in .export-work/rebuilt-store. Add --activate to make it the public one.');
    return;
  }

  await rm(store, { recursive: true, maxRetries: 10, retryDelay: 500 });
  await rename(rebuilt, store);
  let next = index;
  for (const { gtnhVersion } of exported.reverse()) {
    const version = versions.find((entry) => entry.version.manifest.gtnhVersion === gtnhVersion)!;
    log(`${gtnhVersion}: building its questbook`);
    const { datasetId } = version.version.manifest;
    await options.questbook(gtnhVersion, runDirectory(gtnhVersion), datasetId);
    next = withActivated(next, version, nextRolloutEpoch(next, gtnhVersion));
  }
  await writeVersionsIndex(publicRoot, next);
  await buildBlockColors(root);
  log('The rebuilt store is the public one.');
}
