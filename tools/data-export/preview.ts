import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { recordPageSelections } from '../../src/lib/dataset/recordPages';
import type { GeneratedPackManifest } from '../pack-builder/manifest';
import { withPublishedVersion, type VersionsIndex } from './lib';

// Preview a staged manifest on its own origin without advancing the public index.
const datasetId = process.argv[2];
if (!datasetId || !/^[\w.-]+-v7-r[a-f0-9]+$/.test(datasetId))
  throw new Error('Supply a staged format-7 dataset ID');
const manifestPath = 'data/' + datasetId + '/pack-manifest.json';
const manifest: GeneratedPackManifest = JSON.parse(
  await readFile('public/' + manifestPath, 'utf8'),
);
if (manifest.datasetId !== datasetId)
  throw new Error('Staged dataset ID does not match its manifest');
const index: VersionsIndex = JSON.parse(await readFile('public/versions-v7.json', 'utf8'));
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
      },
    },
  ],
});
await server.listen();
server.printUrls();
