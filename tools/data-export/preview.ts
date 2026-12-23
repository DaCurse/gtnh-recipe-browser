// Serve the app as if every staged dataset were already public, without
// touching the public version index.
//
//   npm run dev:staged     development server, for working on the app
//   npm run staging        production build, to check a release before pushing it
//
// Another port: npm run dev:staged -- --port 5193
// For a phone on the same network: npm run staging -- --lan
import { parseArgs } from 'node:util';
import { createServer, preview } from 'vite';
import { stagedSite } from './staged-site';

const { plugin, datasetIds } = await stagedSite();
if (!datasetIds.length)
  throw new Error('No dataset is staged; run npm run export -- <version> first');

const { values: options } = parseArgs({
  options: {
    built: { type: 'boolean', default: false },
    port: { type: 'string', default: '5192' },
    lan: { type: 'boolean', default: false },
  },
});
const address = {
  host: options.lan ? '0.0.0.0' : '127.0.0.1',
  port: Number(options.port),
  strictPort: true,
};
if (options.built) {
  // Any host name: a tunnel to a phone brings its own. The files are public anyway.
  const server = await preview({ preview: { ...address, allowedHosts: true }, plugins: [plugin] });
  server.printUrls();
} else {
  const server = await createServer({ server: address, plugins: [plugin] });
  await server.listen();
  server.printUrls();
}
console.log(`  Staged: ${datasetIds.join(', ')}`);
