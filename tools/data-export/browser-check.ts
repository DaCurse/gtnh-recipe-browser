#!/usr/bin/env node
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { freemem } from 'node:os';
import { join, normalize } from 'node:path';
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { build, preview, type Plugin } from 'vite';
import { inParallel, storedVersions } from '../shared-store/storeFiles';
import { stagedSite } from './staged-site';

const USAGE = `Open a dataset in the browser and compare it with what NEI showed during its export.

  npm run export:check -- <version> [tab or class pattern] [--accept]

Checks the tabs of every sample item, draws the first, middle and last page of
every NEI tab, opens every multiblock and draws the mobs of quests and Mob Info. Fails on
another tab order, a missing page, item or text, overlapping text, a multiblock
that shows nothing, and a mob that looks different. The pictures, next to the
game's, are in .export-work/runs/<version>/browser. Runs as the last step of
npm run export.

  --accept   Record what the pages differ in now as known, in
             tests/browser/nei-known-differences.json. Look at the pictures first
`;

/** Free memory that one check needs. With less they run one after the other. */
const CHECK_BYTES = 2 * 2 ** 30;

/** Datasets are gigabytes, so the check's build reads them in place. */
const publicFiles: Plugin = {
  name: 'public-files',
  configurePreviewServer: ({ middlewares }) =>
    void middlewares.use((request, response, next) => {
      const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
      const file = normalize(join('public', path));
      if (!file.startsWith(`public`)) return next();
      stat(file).then(
        (found) => {
          if (!found.isFile()) return next();
          if (file.endsWith('.json')) response.setHeader('Content-Type', 'application/json');
          response.setHeader('Content-Length', found.size);
          createReadStream(file).pipe(response);
        },
        () => next(),
      );
    }),
};

function check(script: string, args: string[]): Promise<boolean> {
  const child = spawn(process.execPath, [script, ...args], { stdio: 'inherit', windowsHide: true });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolve(code === 0));
  });
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { accept: { type: 'boolean', default: false } },
  });
  const [version, pattern = ''] = positionals;
  if (!version) {
    console.log(USAGE);
    return 2;
  }
  const { plugin, datasetIds } = await stagedSite();
  const owned = (ids: readonly string[]) =>
    ids.filter((id) => id.startsWith(`${version}-v7-`)).at(-1);
  const datasetId =
    owned(datasetIds) ??
    owned(
      (await storedVersions('public/store')).map(({ version: { manifest } }) => manifest.datasetId),
    );
  if (!datasetId) throw new Error(`No dataset of ${version}; run npm run export -- ${version}`);
  const run = join('.export-work/runs', version);
  const outDir = join(process.cwd(), '.export-work/browser-check');
  await build({
    mode: 'browser-check',
    logLevel: 'error',
    build: {
      outDir,
      emptyOutDir: true,
      copyPublicDir: false,
      rollupOptions: {
        input: [
          'index.html',
          'tests/browser/nei-pages/index.html',
          'tests/browser/mobs/index.html',
        ],
      },
    },
  });
  const server = await preview({
    logLevel: 'warn',
    build: { outDir },
    preview: { host: '127.0.0.1', port: 5196 },
    plugins: [plugin, publicFiles],
  });
  try {
    const url = new URL(server.resolvedUrls!.local[0]!);
    url.searchParams.set('version', datasetId);
    console.log(`Checking ${datasetId}`);
    const captured = join(run, 'export');
    const checks: Array<() => Promise<boolean>> = [
      () =>
        check('tests/browser/nei-pages.mjs', [
          url.href,
          captured,
          join(run, 'browser'),
          pattern,
          values.accept ? '--accept' : '',
        ]),
    ];
    if (pattern === '')
      checks.push(
        () =>
          check('tests/browser/nei-parity.mjs', [url.href, join(captured, 'nei-reference.json')]),
        () => check('tests/browser/multiblock-pages.mjs', [url.href, run, join(run, 'browser')]),
        () =>
          check('tests/browser/mob-pages.mjs', [
            url.href,
            captured,
            join(run, 'mob-figures.json'),
            join(run, 'browser'),
          ]),
      );
    const together = freemem() >= CHECK_BYTES * checks.length;
    const passed = await inParallel(checks, together ? checks.length : 1, (start) => start());
    return passed.every(Boolean) ? 0 : 1;
  } finally {
    await server.close();
  }
}

process.exitCode = await main();
