#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { build, preview } from 'vite';
import { SITE_URL } from './harness.mjs';

const USAGE = `Check the built app in a real browser.

  npm run test:browser -- [name ...] [options]

Builds the app, then runs the named checks, or all of them.

  --url <app-url>     Check a running app instead of a new build
  --pictures <dir>    Save the screenshots some checks take
  --list              Show the names of the checks

shell-upgrade needs two builds and is run on its own:
  node tests/browser/shell-upgrade.mjs <old-dist> <new-dist>
npm run export:check compares a dataset with the game.`;
const DIRECTORY = import.meta.dirname;
/** Not checks of one running app. */
const SEPARATE = new Set([
  'harness',
  'run',
  'shell-upgrade',
  'nei-pages',
  'nei-parity',
  'multiblock-pages',
  'mob-pages',
]);
/** They measure how fast the app answers, so nothing else may run next to them. */
const TIMED = new Set(['cached-startup', 'item-loading', 'startup-responsiveness']);
/** They need a build with reporting settings, so a running app rarely suits them. */
const REPORTING = new Set([
  'analytics',
  'feature-analytics',
  'finder-analytics',
  'feedback',
  'topic-analytics',
]);
const LIMIT = 5 * 60_000;
/** A check holds a whole dataset, and the page crashes when memory runs out. */
const MEMORY = 2.5 * 1024 ** 3;

/** Build with made-up reporting settings, which only take effect at SITE_URL. */
async function serveBuild() {
  Object.assign(process.env, {
    VITE_POSTHOG_TOKEN: 'phc_browser_checks',
    VITE_SITE_URL: SITE_URL,
    VITE_FEEDBACK_WORKER_URL: 'https://feedback.example',
  });
  const outDir = 'node_modules/.cache/browser-checks';
  await build({ build: { outDir, emptyOutDir: true }, logLevel: 'error' });
  process.env.GLOSSARY_SCRIPT = (await readdir(join(outDir, 'assets'))).find((name) =>
    /^glossary-[\w-]+\.js$/.test(name),
  );
  return preview({
    build: { outDir },
    preview: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
  });
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: 'string' },
    pictures: { type: 'string' },
    list: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});
const known = (await readdir(DIRECTORY))
  .filter((name) => name.endsWith('.mjs'))
  .map((name) => name.slice(0, -4))
  .filter((name) => !SEPARATE.has(name));

function check(name, url) {
  const started = Date.now();
  const args = [join(DIRECTORY, `${name}.mjs`), url];
  if (values.pictures) args.push(join(values.pictures, name));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (text) => (output += text));
    const timer = setTimeout(() => {
      output += `\nStopped after ${LIMIT / 60_000} minutes`;
      child.kill();
    }, LIMIT);
    child.on('close', (code) => {
      clearTimeout(timer);
      const seconds = Math.round((Date.now() - started) / 1000);
      console.log(`${code === 0 ? 'ok    ' : 'FAILED'} ${name} (${seconds}s)`);
      if (code !== 0) console.log(output.trim().replace(/^/gm, '       '));
      resolve(code === 0);
    });
  });
}

async function runAll(names, url, workers) {
  const queue = [...names];
  const failed = [];
  await Promise.all(
    Array.from({ length: workers }, async () => {
      for (let name = queue.shift(); name; name = queue.shift())
        if (!(await check(name, url))) failed.push(name);
    }),
  );
  return failed;
}

async function main() {
  if (values.help || values.list) {
    console.log(values.help ? USAGE : known.join('\n'));
    return 0;
  }
  const unknown = positionals.filter((name) => !known.includes(name));
  if (unknown.length) {
    console.error(`Unknown check ${unknown.join(', ')}. Use --list to see them.`);
    return 2;
  }
  const server = values.url ? undefined : await serveBuild();
  try {
    const url = values.url ?? `http://127.0.0.1:${server.httpServer.address().port}/`;
    const names = positionals.length
      ? positionals
      : known.filter((name) => server || !REPORTING.has(name));
    const failed = [
      ...(await runAll(
        names.filter((name) => !TIMED.has(name)),
        url,
        Math.max(
          1,
          Math.min(4, Math.floor(availableParallelism() / 4), Math.floor(freemem() / MEMORY)),
        ),
      )),
      ...(await runAll(
        names.filter((name) => TIMED.has(name)),
        url,
        1,
      )),
    ];
    console.log(
      failed.length
        ? `${failed.length} of ${names.length} checks failed: ${failed.join(', ')}`
        : `All ${names.length} checks passed`,
    );
    return failed.length ? 1 : 0;
  } finally {
    server?.httpServer.close();
    server?.httpServer.closeAllConnections();
  }
}

process.exitCode = await main();
