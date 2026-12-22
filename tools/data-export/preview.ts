import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, normalize } from 'node:path';
import { createServer } from 'vite';
import { recordPageSelections } from '../../src/lib/dataset/recordPages';
import type { GeneratedPackManifest } from '../pack-builder/manifest';
import { withPublishedVersion, type VersionsIndex } from './lib';

// Preview a staged manifest on its own origin without advancing the public index.
// Accepts a dataset ID, or a GTNH version with one staged dataset.
const request = process.argv[2];
const index: VersionsIndex = JSON.parse(await readFile('public/versions-v7.json', 'utf8'));
const staged = (await readdir('public/data')).filter(
  (id) =>
    (id === request || id.startsWith(`${request}-v7-r`)) &&
    (id === request || !index.versions.some((version) => version.datasetId === id)),
);
if (!request || staged.length !== 1)
  throw new Error(
    `Supply a GTNH version with one staged dataset, or its dataset ID; found ${staged.length}`,
  );
const datasetId = staged[0]!;
const manifestPath = 'data/' + datasetId + '/pack-manifest.json';
const manifest: GeneratedPackManifest = JSON.parse(
  await readFile('public/' + manifestPath, 'utf8'),
);
if (manifest.datasetId !== datasetId)
  throw new Error('Staged dataset ID does not match its manifest');
const pages = new Set(
  manifest.catalogAssets.flatMap((asset) =>
    recordPageSelections(asset).map((segment) => segment[0]),
  ),
);
const generatedAt = new Date().toISOString();
const preview = withPublishedVersion(
  index,
  {
    datasetId,
    gtnhVersion: manifest.gtnhVersion,
    revision: manifest.revision,
    publishedAt: generatedAt,
    packManifestUrl: './' + manifestPath,
    catalogBytes: [...pages].reduce((sum, id) => sum + manifest.recordPages[id]!.bytes, 0),
    offlineBytes: manifest.totals.offlineBytes,
  },
  generatedAt,
  (index.rollout?.epoch ?? 0) + 1,
);
// The export command leaves the matching questbook next to its run.
const questbook = join('.export-work/runs', manifest.gtnhVersion, 'questbook');
const server = await createServer({
  server: { host: '127.0.0.1', port: 5192 },
  plugins: [
    {
      name: 'staged-dataset',
      configureServer(server) {
        server.middlewares.use('/versions-v7.json', (_request, response) => {
          response.setHeader('Content-Type', 'application/json');
          response.setHeader('Cache-Control', 'no-store');
          response.end(JSON.stringify(preview));
        });
        server.middlewares.use('/quests', (incoming, response, next) => {
          const name = normalize(new URL(incoming.url ?? '/', 'http://localhost').pathname);
          const path = join(questbook, 'quests', name);
          if (!/\.(?:json|mpk)$/.test(name) || !existsSync(path)) return next();
          response.setHeader('Cache-Control', 'no-store');
          readFile(path).then((bytes) => response.end(bytes), next);
        });
      },
    },
  ],
});
await server.listen();
server.printUrls();
