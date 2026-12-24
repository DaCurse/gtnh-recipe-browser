#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { packMultiblocks } from '../multiblocks/build';
import { gameArguments, runMultiblockGame } from './client';
import { buildExporter } from './exporter-build';
import { resolveRelease } from './release';
import { fingerprint, formatDuration, Stages } from './stages';
import { acquireLock, checkResources, discoverToolchain } from './toolchain';

const USAGE = `Record the structures of multiblocks and pack them for the app.

  npm run export:multiblocks -- <version> [name ...] [options]

Names are the ones the game shows, such as "Electric Blast Furnace". Without
names it uses ${'tools/multiblocks/sample.json'}. Repeats only the steps whose
inputs changed.

  --all              Record every multiblock
  --fresh            Start the game again even if nothing changed
  --cache <folder>   Use the downloads and builds of another checkout
  --heap <size>      Java heap of the game client (default 6G)
`;

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      all: { type: 'boolean', default: false },
      fresh: { type: 'boolean', default: false },
      cache: { type: 'string' },
      heap: { type: 'string', default: '6G' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [version, ...given] = positionals;
  if (values.help || !version) {
    console.log(USAGE);
    return values.help ? 0 : 2;
  }
  if (!/^\d+[MG]$/.test(values.heap)) throw new Error('--heap must be a size such as 6G');
  if (values.all && given.length) throw new Error('Give either names or --all');
  const root = process.cwd();
  const { default: sample } = await import('../multiblocks/sample.json', {
    with: { type: 'json' },
  });
  const names = values.all ? [] : given.length ? given : sample;
  const cacheDirectory = resolve(values.cache ?? '.export-work/direct-export-cache');
  if (values.cache && !existsSync(cacheDirectory)) throw new Error(`There is no ${cacheDirectory}`);
  const workDirectory = join(root, '.export-work/runs', version);
  const exportDirectory = join(workDirectory, 'multiblocks');
  await mkdir(join(workDirectory, 'logs'), { recursive: true });
  const release = await acquireLock(join(cacheDirectory, 'export.lock'));
  const started = Date.now();
  const log = (message: string): void =>
    console.log(`[${formatDuration(Date.now() - started).padStart(7)}] ${message}`);
  try {
    const toolchain = discoverToolchain(root);
    const gtnh = await resolveRelease({ root, cacheDirectory, version, toolchain, log });
    log('exporter: checking the build for this release');
    const exporter = await buildExporter({ root, cacheDirectory, release: gtnh, toolchain });
    const stages = new Stages(workDirectory, log, new Set(values.fresh ? ['multiblocks'] : []));
    const game = await stages.run(
      'multiblocks',
      await fingerprint(root, {
        files: ['tools/data-export/client.ts', 'tools/data-export/client-options.ts'],
        values: [gtnh.archive.sha256, exporter.key, gameArguments(gtnh), names],
      }),
      ['multiblocks'],
      async () => {
        await checkResources(workDirectory, { diskGb: 8, ramGb: 3 });
        const result = await runMultiblockGame(
          {
            release: gtnh,
            exporter,
            toolchain,
            root,
            cacheDirectory,
            workDirectory,
            exportDirectory,
            heap: values.heap,
            log,
          },
          names,
        );
        await writeFile(
          join(exportDirectory, 'problems.json'),
          `${JSON.stringify(result.problems, null, 2)}\n`,
        );
        return result;
      },
    );
    for (const problem of game.problems)
      log(`problem: ${problem.subject}: ${problem.error.split('\n')[0]}`);
    await packMultiblocks({ root, version, source: exportDirectory, log });
    return 0;
  } catch (error) {
    log(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  } finally {
    await release();
  }
}

process.exitCode = await main();
