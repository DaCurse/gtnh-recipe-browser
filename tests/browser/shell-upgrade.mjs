import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, join, extname } from 'node:path';
import assert from 'node:assert/strict';
import { launchBrowser } from './harness.mjs';

// Optional browser harness: actual previous production shell/worker, no synthetic legacy app.
const [oldDirectory, newDirectory, workerOnly] = process.argv.slice(2);
if (!newDirectory)
  throw new Error('Usage: node tests/browser/shell-upgrade.mjs <old-dist> <new-dist>');
const oldRoot = resolve(oldDirectory);
const newRoot = resolve(newDirectory);
const json = async (path) => JSON.parse(await readFile(path, 'utf8'));
const newIndex = await json(join(newRoot, 'versions-v8.json'));
// The first shell that reads the shared store replaces one that reads format 7.
const oldIndex = await json(join(oldRoot, 'versions-v8.json')).catch(() =>
  json(join(oldRoot, 'versions-v7.json')),
);
const targetDatasetId =
  newIndex.versions.find((version) => version.gtnhVersion === oldIndex.versions[0].gtnhVersion)
    ?.datasetId ??
  newIndex.rollout?.targetDatasetId ??
  newIndex.versions[0].datasetId;
const oldDataset = oldIndex.versions[0].packManifestUrl;
const manifest = await json(join(oldRoot, oldDataset));
const stalledUrl = manifest.storeVersion
  ? manifest.files[manifest.parts.find(({ key }) => key?.startsWith('ids')).file].name
  : manifest.recordPages.find((page) => page.family === 'bootstrap' || !page.family).url;
const stalledPath = new URL(stalledUrl, `http://localhost/${oldDataset}`).pathname;
let upgraded = false;
let stalled = 0;
const navigations = [];
const sockets = new Set();
const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  if (
    url.pathname === '/sw.js' ||
    url.pathname === '/sw-takeover.js' ||
    /^\/versions-v\d\.json$/.test(url.pathname)
  )
    console.log('Request', url.pathname, upgraded);
  if (!upgraded && url.pathname === stalledPath) {
    stalled++;
    return;
  }

  try {
    const pathname = url.pathname === '/' ? '/index.html' : url.pathname;
    const path = resolve(upgraded ? newRoot : oldRoot, `.${pathname}`);
    if (!path.startsWith(upgraded ? newRoot : oldRoot)) throw new Error('Invalid path');
    const data = await readFile(path);
    const types = {
      '.js': 'application/javascript',
      '.html': 'text/html',
      '.json': 'application/json',
      '.css': 'text/css',
    };
    response.writeHead(200, {
      'Content-Type': types[extname(path)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    response.end(data);
  } catch {
    response.writeHead(404);
    response.end();
  }
});
server.on('connection', (socket) => {
  sockets.add(socket);
  socket.on('close', () => sockets.delete(socket));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}/`;
const browser = await launchBrowser();
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const params = new URLSearchParams({
    version: oldIndex.versions[0].datasetId,
    item: 'missing-item',
    search: 'steel',
    view: 'usages',
    special: 'gtOreVein',
    'special-scope': 'all',
  });
  if (workerOnly === '--worker-only') {
    await context.addInitScript(() => {
      const original = navigator.serviceWorker.addEventListener.bind(navigator.serviceWorker);
      navigator.serviceWorker.addEventListener = (type, ...args) => {
        if (type !== 'controllerchange') original(type, ...args);
      };
    });
  }
  const pages = await Promise.all([context.newPage(), context.newPage()]);
  for (const page of pages) {
    page.on('request', (request) => {
      if (request.isNavigationRequest()) navigations.push(new URL(request.url()).search);
    });
    page.on('pageerror', (error) => console.error(error.message));
    console.log('Opening previous shell');
    await page.goto(`${origin}?${params}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, {
      timeout: 20_000,
    });
    console.log('Previous worker controls tab');
  }
  await pages[0].waitForFunction(() => navigator.serviceWorker.controller !== null);
  assert(stalled > 0, 'Previous catalog must be stalled before updating');
  const before = navigations.length;
  upgraded = true;
  const start = Date.now();
  console.log('Starting update');
  await pages[0].evaluate(() =>
    navigator.serviceWorker.getRegistration().then((registration) => registration.update()),
  );
  console.log('Update discovered');
  for (const page of pages) {
    await page
      .waitForURL((url) => url.searchParams.get('version') === targetDatasetId, {
        timeout: 30_000,
        waitUntil: 'domcontentloaded',
      })
      .catch(async (error) => {
        console.error(
          JSON.stringify({
            url: page.url(),
            body: await page.locator('body').innerText(),
            navigations,
            worker: await page.evaluate(() =>
              navigator.serviceWorker.getRegistration().then((r) => ({
                active: r.active?.state,
                waiting: r.waiting?.state,
                installing: r.installing?.state,
              })),
            ),
          }),
        );
        throw error;
      });
    await page.getByText('This item isn’t in').waitFor({ timeout: 60_000 });
  }
  assert(
    navigations.slice(before).some((search) => search === `?${params}`),
    'Worker navigation must preserve all original parameters',
  );
  const settled = navigations.length;
  assert.equal(settled - before, pages.length, 'Each open tab must navigate exactly once');
  await pages[0].waitForTimeout(3_000);
  assert.equal(navigations.length, settled, 'No reload loop after takeover');
  await context.setOffline(true);
  await pages[0].reload({ waitUntil: 'domcontentloaded' });
  await pages[0].getByText('This item isn’t in').waitFor({ timeout: 60_000 });
  console.log(
    JSON.stringify(
      {
        stalledCatalogRequests: stalled,
        tabs: pages.length,
        takeoverMs: Date.now() - start,
        navigationCount: settled - before,
        navigationUrls: navigations.slice(before, settled),
        offlineWarmReload: true,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  for (const socket of sockets) socket.destroy();
  await new Promise((resolve) => server.close(resolve));
}
