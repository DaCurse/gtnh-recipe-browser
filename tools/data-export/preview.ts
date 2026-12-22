// Serve the app as if every staged dataset were already public, without
// touching the public version index.
//
//   npm run dev:staged     development server, for working on the app
//   npm run staging        production build, to check a release before pushing it
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, normalize } from 'node:path';
import { createServer, preview, type Connect, type Plugin } from 'vite';
import { compareGtnhVersions } from '../../src/lib/dataset/datasetVersions';
import { recordPageSelections } from '../../src/lib/dataset/recordPages';
import type { GeneratedPackManifest } from '../pack-builder/manifest';
import { nextRolloutEpoch, withPublishedVersion, type VersionsIndex } from './lib';

interface QuestIndex {
  versions: Array<{ version: string }>;
}
const QUEST_INDEXES = ['versions.json', 'links-versions.json'];

const readJson = async <T>(path: string): Promise<T> =>
  JSON.parse(await readFile(path, 'utf8')) as T;

/** The export command leaves the matching questbook next to its run. */
const questDirectory = (gtnhVersion: string): string =>
  join('.export-work/runs', gtnhVersion, 'questbook/quests');

/** Datasets in `public/data` that the index does not list, oldest release first. */
async function stagedManifests(index: VersionsIndex): Promise<GeneratedPackManifest[]> {
  const published = new Set(index.versions.map(({ datasetId }) => datasetId));
  const manifests = await Promise.all(
    (await readdir('public/data'))
      .filter((id) => !published.has(id))
      .map((id) => readJson<GeneratedPackManifest>(`public/data/${id}/pack-manifest.json`)),
  );
  return manifests.sort((left, right) => compareGtnhVersions(left.gtnhVersion, right.gtnhVersion));
}

/** The index as it will be once each staged dataset is activated in turn. */
function activated(index: VersionsIndex, manifest: GeneratedPackManifest): VersionsIndex {
  const generatedAt = new Date().toISOString();
  const pages = new Set(
    manifest.catalogAssets.flatMap((asset) => recordPageSelections(asset).map(([page]) => page)),
  );
  return withPublishedVersion(
    index,
    {
      datasetId: manifest.datasetId,
      gtnhVersion: manifest.gtnhVersion,
      revision: manifest.revision,
      publishedAt: generatedAt,
      packManifestUrl: `./data/${manifest.datasetId}/pack-manifest.json`,
      catalogBytes: [...pages].reduce((sum, page) => sum + manifest.recordPages[page]!.bytes, 0),
      offlineBytes: manifest.totals.offlineBytes,
    },
    generatedAt,
    nextRolloutEpoch(index, manifest.gtnhVersion),
  );
}

async function questIndex(name: string, versions: readonly string[]): Promise<QuestIndex> {
  const index = await readJson<QuestIndex>(join('public/quests', name));
  for (const version of versions) {
    const path = join(questDirectory(version), name);
    if (!existsSync(path)) continue;
    const staged = (await readJson<QuestIndex>(path)).versions.filter(
      (entry) => entry.version === version,
    );
    index.versions = [...staged, ...index.versions.filter((entry) => entry.version !== version)];
  }
  return index;
}

const published = await readJson<VersionsIndex>('public/versions-v7.json');
const staged = await stagedManifests(published);
if (!staged.length) throw new Error('No dataset is staged; run npm run export -- <version> first');
const stagedVersions = staged.map(({ gtnhVersion }) => gtnhVersion);
const overlay = new Map<string, unknown>([
  ['/versions-v7.json', staged.reduce(activated, published)],
]);
for (const name of QUEST_INDEXES)
  overlay.set(`/quests/${name}`, await questIndex(name, stagedVersions));

const serveStaged: Connect.NextHandleFunction = (request, response, next) => {
  const path = new URL(request.url ?? '/', 'http://localhost').pathname;
  const json = overlay.get(path);
  if (json) {
    response.setHeader('Content-Type', 'application/json');
    response.setHeader('Cache-Control', 'no-store');
    response.end(JSON.stringify(json));
    return;
  }
  const quest = /^\/quests\/([0-9a-f]+(?:\.links)?\.mpk)$/.exec(path)?.[1];
  const file = stagedVersions
    .map((version) => normalize(join(questDirectory(version), quest ?? '')))
    .find((candidate) => quest && existsSync(candidate));
  if (file) readFile(file).then((bytes) => response.end(bytes), next);
  else next();
};
const plugin: Plugin = {
  name: 'staged-datasets',
  configureServer: ({ middlewares }) => void middlewares.use(serveStaged),
  configurePreviewServer: ({ middlewares }) => void middlewares.use(serveStaged),
};

const address = { host: '127.0.0.1', port: 5192, strictPort: true };
if (process.argv.includes('--built')) {
  // Any host name: a tunnel to a phone brings its own. The files are public anyway.
  const server = await preview({ preview: { ...address, allowedHosts: true }, plugins: [plugin] });
  server.printUrls();
} else {
  const server = await createServer({ server: address, plugins: [plugin] });
  await server.listen();
  server.printUrls();
}
console.log(`  Staged: ${staged.map(({ datasetId }) => datasetId).join(', ')}`);
