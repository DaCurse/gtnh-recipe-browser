/**
 * Compares today's datasets with a shared store in a real browser.
 *
 *   node tools/shared-store/browser/run.mjs <store> speed <version> [CPU slowdown]
 *   node tools/shared-store/browser/run.mjs <store> verify <version>
 *
 * Run `verify.ts` for the same version first. It writes what to expect.
 */
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, normalize, resolve } from 'node:path';
import { build } from 'vite';
import { launchBrowser } from '../../../tests/browser/harness.mjs';

const [store, mode, version, slowdown = '1'] = process.argv.slice(2);
if (!store || !['speed', 'verify'].includes(mode) || !version)
  throw new Error('Usage: run.mjs <store> speed|verify <version> [CPU slowdown]');
const root = resolve(import.meta.dirname, '../../..');
const roots = { public: join(root, 'public'), store: resolve(store) };

const bundle = await build({
  configFile: false,
  logLevel: 'warn',
  root,
  publicDir: false,
  build: {
    write: false,
    target: 'es2022',
    lib: { entry: join(import.meta.dirname, 'page.ts'), formats: ['es'], fileName: 'page' },
  },
});
const script = [bundle].flat()[0].output[0].code;
const datasets = await readdir(join(roots.public, 'data'));
const rangeEncodings = new Set();

const server = createServer(async (request, response) => {
  try {
    const { pathname } = new URL(request.url, 'http://localhost');
    const [, area, ...rest] = decodeURIComponent(pathname).split('/');
    if (area === '') return response.setHeader('Content-Type', 'text/html').end('<!doctype html>');
    if (area === 'published')
      return response.end(datasets.find((name) => name.startsWith(`${rest[0]}-v7-`)));
    const path = normalize(join(roots[area] ?? '', ...rest));
    if (!roots[area] || !path.startsWith(roots[area])) return response.writeHead(404).end();
    const { size } = await stat(path);
    const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '');
    if (!range) {
      response.setHeader('Content-Length', size);
      return createReadStream(path).pipe(response);
    }
    rangeEncodings.add(request.headers['accept-encoding']);
    const [start, end] = [Number(range[1]), Number(range[2])];
    response.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': end - start + 1,
    });
    createReadStream(path, { start, end }).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const address = `http://127.0.0.1:${server.address().port}/`;
const browser = await launchBrowser({ args: ['--enable-unsafe-swiftshader'] });

async function openPage() {
  const page = await (await browser.newContext()).newPage();
  await page.goto(address);
  await page.addScriptTag({ content: script, type: 'module' });
  await page.waitForFunction(() => 'bench' in globalThis);
  return page;
}

const megabytes = (bytes) => Math.round(bytes / 1e4) / 100;

async function startup(name) {
  const runs = [];
  for (let run = 0; run < 3; run++) {
    const page = await openPage();
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: Number(slowdown) });
    const result = await page.evaluate(([call, id]) => globalThis.bench[call](id), [name, version]);
    await session.send('HeapProfiler.collectGarbage');
    const { usedSize, backingStorageSize = 0 } = await session.send('Runtime.getHeapUsage');
    runs.push({ ...result, memory: megabytes(usedSize + backingStorageSize) });
    await page.context().close();
  }
  runs.sort((left, right) => left.ms - right.ms);
  const { ms, requests, bytes, memory } = runs[1];
  return { ms, requests, MB: megabytes(bytes), 'memory MB': memory };
}

const summary = (results) => {
  const middle = (key) =>
    results.map((result) => result[key]).sort((a, b) => a - b)[results.length >> 1];
  return {
    'median ms': middle('ms'),
    'slowest ms': Math.max(...results.map(({ ms }) => ms)),
    'median requests': middle('requests'),
    'median MB': megabytes(middle('bytes')),
  };
};

try {
  console.log(`${browser.version()} · ${version} · CPU ${slowdown}× slower`);
  if (mode === 'verify') {
    const shares = 4;
    const counts = await Promise.all(
      Array.from({ length: shares }, async (_, share) => {
        const page = await openPage();
        return page.evaluate(
          ([id, part, parts]) => globalThis.bench.verify(id, part, parts),
          [version, share, shares],
        );
      }),
    );
    const total = (key) => counts.reduce((sum, count) => sum + count[key], 0);
    console.log(`Identical in the browser: ${total('parts')} parts, ${total('packs')} icon packs`);
    const page = await openPage();
    console.log('Picture', await page.evaluate((id) => globalThis.bench.picture(id), version));
  } else {
    console.table({ today: await startup('startToday'), store: await startup('startStore') });
    const items = JSON.parse(
      await readFile(join(roots.store, 'work', `${version}.items.json`), 'utf8'),
    );
    const page = await openPage();
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: Number(slowdown) });
    const call = (name) =>
      page.evaluate(
        ([method, id, list]) => globalThis.bench[method](id, list),
        [name, version, items],
      );
    console.table({
      today: summary(await call('itemsToday')),
      store: summary(await call('itemsStore')),
    });
    const icons = await page.evaluate((id) => globalThis.bench.icons(id, 30), version);
    console.log('Icons, average of', icons.count, icons.store, 'today', icons.today);
  }
  console.log('Accept-Encoding of range requests:', [...rangeEncodings]);
} finally {
  await browser.close();
  server.close();
}
