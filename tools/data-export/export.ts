#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { appendFile, cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import {
  EXPORT_FILES,
  finishedRecording,
  gameArguments,
  isRecorded,
  recordingDigest,
  runGame,
  runMultiblockGame,
} from './client';
import { buildExporter } from './exporter-build';
import { assertNativeTabs } from './nei-tabs';
import { compareGtnhVersions } from '../../src/lib/dataset/datasetVersions';
import type { MultiblockReport } from '../multiblocks/recording';
import {
  describeDifference,
  KNOWN_DIFFERENCES,
  newDifferences,
  type KnownDifference,
} from '../multiblocks/differences';
import { assertEnoughMobs, encodeParts, packMobs, type RawMobs } from '../mobs/mobPack';
import type { QuestMobRequests } from '../questbook/mobs';
import { removeVersions, storedVersions } from '../shared-store/storeFiles';
import { readVersionsIndex } from '../shared-store/versionsIndex';
import { tabsToReview } from './nei-reference';
import {
  buildDataset,
  buildSidecar,
  findRegressions,
  missingMultiblockGoods,
  packLayout,
  PROCESSOR_FILES,
  runProcessor,
  SIDECAR_FILES,
  storedSummary,
  supersededPreviews,
  validateExport,
  type ExportSummary,
} from './processing';
import { nextRolloutEpoch } from './lib';
import { rebuildStore } from './rebuild-store';
import { resolveRelease } from './release';
import { fingerprint, formatDuration, Stages } from './stages';
import { updateWornItems } from './worn-items';
import {
  acquireLock,
  capture,
  checkResources,
  discoverToolchain,
  run,
  type Toolchain,
} from './toolchain';

const USAGE = `Export a GTNH release into a verified browser dataset.

  npm run export -- <version> [options]
  npm run export -- --rebuild-store [--activate]

Downloads the official client, runs it without a visible window, builds the
pack, checks it, stages it in public/store and compares its pages with the
game's in a browser. It never touches the public version index. Running the same
command again continues after a failure and repeats only the steps whose inputs
changed.

  --no-stage         Stop after the pack is built and checked
  --activate         Also make the staged dataset the public one for its version.
                     Needs every NEI tab compared with the game (npm run nei:review)
  --fresh <steps>    Repeat steps even if nothing changed: game, multiblocks,
                     multiblock-pack, mobs, sidecar, processor, pack,
                     stage or all
  --keep-game        Build from the last game runs even though the exporter changed.
                     Use it when only the later steps have something new. Add
                     --fresh multiblocks to record only the multiblocks again
  --accept-losses    Stage even though the dataset has less data than before.
                     Use it only after checking the listed losses
  --skip-browser     Don't compare the pages with the game in a browser at the end
  --archive <file>   Use a downloaded client archive instead of downloading it
  --heap <size>      Java heap of the game client (default 6G)
  --rebuild-store    Build the store again from the last export of every public
                     version, without what older data left in it
`;

const STEPS = [
  'game',
  'multiblocks',
  'multiblock-pack',
  'mobs',
  'sidecar',
  'processor',
  'pack',
  'stage',
] as const;
const SUMMARIES = 'tools/data-export/summaries';
const CACHE = '.export-work/direct-export-cache';
const LOCK = `${CACHE}/export.lock`;
/** Between releases content moves around; the same release must stay the same. */
const SAME_VERSION_TOLERANCE = 0.01;
const OTHER_VERSION_TOLERANCE = 0.25;

interface Report {
  version: string;
  status: 'complete' | 'failed';
  datasetId?: string;
  staged?: string;
  activated?: boolean;
  failedStep?: string;
  /** Where the error came from; the console only shows the message. */
  stack?: string;
  error?: string;
  /** Data the game could not provide. Each one needs a fix or a documented reason. */
  problems: Array<{ subject: string; error: string }>;
  losses: string[];
  /** The pages were compared with the game's in a browser. */
  compared?: boolean;
  /** NEI tabs whose page nobody has compared with the game. They do not stop an export. */
  tabsToReview: string[];
  milliseconds: number;
  steps: Array<{ stage: string; milliseconds: number; reused: boolean }>;
  gameSteps?: Array<{ step: string; milliseconds: number }>;
  checks?: unknown;
}

/**
 * What the new dataset must not fall behind: the last staged export and the
 * public dataset, each of this version or else of the closest earlier one. The
 * recorded summary alone would accept a loss that an earlier export already had.
 */
async function referenceSummaries(
  root: string,
  version: string,
): Promise<Array<{ version: string; source: string; summary: ExportSummary }>> {
  const releases = Object.keys(
    JSON.parse(await readFile(join(root, 'tools/data-export/releases.json'), 'utf8')) as object,
  ).sort(compareGtnhVersions);
  const earlier = releases.slice(0, releases.indexOf(version) + 1).reverse();
  const index = await readVersionsIndex(join(root, 'public'));
  const references = [];
  const recorded = earlier.find((name) => existsSync(join(root, SUMMARIES, `${name}.json`)));
  if (recorded)
    references.push({
      version: recorded,
      source: `the last ${recorded} export`,
      summary: JSON.parse(
        await readFile(join(root, SUMMARIES, `${recorded}.json`), 'utf8'),
      ) as ExportSummary,
    });
  const published = earlier
    .map((name) => index.versions.find((entry) => entry.gtnhVersion === name))
    .find((entry) => entry !== undefined);
  if (published)
    references.push({
      version: published.gtnhVersion,
      source: `the public ${published.gtnhVersion}`,
      summary: await storedSummary(join(root, 'public/store'), published.datasetId),
    });
  return references;
}

/** Runs one of our scripts on its own, so its memory is free again afterwards. */
function runScript(
  root: string,
  toolchain: Pick<Toolchain, 'environment'>,
  script: string,
  args: string[],
  log: string,
  environment?: NodeJS.ProcessEnv,
): Promise<void> {
  const tsx = join(root, 'node_modules/tsx/dist/cli.mjs');
  return run(toolchain, process.execPath, [tsx, join(root, script), ...args], {
    cwd: root,
    log,
    environment,
  });
}

const buildQuestbook = (
  root: string,
  toolchain: Pick<Toolchain, 'environment'>,
  [version, runDirectory, datasetId]: [string, string, string],
  output: string,
) =>
  runScript(
    root,
    toolchain,
    'tools/questbook/build.ts',
    [version, '--export', runDirectory, datasetId],
    join(runDirectory, 'logs/questbook.log'),
    { QUESTBOOK_OUTPUT: output },
  );

async function rebuild(root: string, activate: boolean): Promise<number> {
  const release = await acquireLock(join(root, LOCK));
  const started = Date.now();
  const log = (message: string) =>
    console.log(`[${formatDuration(Date.now() - started).padStart(7)}] ${message}`);
  try {
    await rebuildStore({
      root,
      activate,
      log,
      questbook: (...book) =>
        buildQuestbook(root, { environment: process.env }, book, join(root, 'public')),
    });
    return 0;
  } catch (error) {
    log(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  } finally {
    await release();
  }
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'no-stage': { type: 'boolean', default: false },
      activate: { type: 'boolean', default: false },
      fresh: { type: 'string' },
      'keep-game': { type: 'boolean', default: false },
      'accept-losses': { type: 'boolean', default: false },
      'skip-browser': { type: 'boolean', default: false },
      archive: { type: 'string' },
      heap: { type: 'string', default: '6G' },
      'rebuild-store': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values['rebuild-store']) {
    if (process.argv.slice(2).some((name) => !['--rebuild-store', '--activate'].includes(name)))
      throw new Error('--rebuild-store takes no version and no option but --activate');
    return rebuild(process.cwd(), values.activate);
  }
  const version = positionals[0];
  if (values.help || !version || positionals.length !== 1) {
    console.log(USAGE);
    return values.help ? 0 : 2;
  }
  if (!/^\d+[MG]$/.test(values.heap)) throw new Error('--heap must be a size such as 6G');
  if (values.activate && values['skip-browser'])
    throw new Error('A dataset goes public only after the browser check; drop --skip-browser');
  const fresh = new Set(values.fresh === 'all' ? STEPS : (values.fresh?.split(',') ?? []));
  for (const step of fresh)
    if (!STEPS.some((known) => known === step)) throw new Error(`Unknown step ${step}`);

  if (values['keep-game'] && fresh.has('game'))
    throw new Error('--keep-game cannot be combined with a fresh game step');

  const root = process.cwd();
  const cacheDirectory = join(root, CACHE);
  const workDirectory = join(root, '.export-work/runs', version);
  const at = (name: string) => join(workDirectory, name);
  const exportDirectory = at('export');
  const reportFile = at('report.json');
  await mkdir(at('logs'), { recursive: true });
  const release = await acquireLock(join(root, LOCK));
  const started = Date.now();
  const log = (message: string): void => {
    const line = `[${formatDuration(Date.now() - started).padStart(7)}] ${message}`;
    console.log(line);
    void appendFile(at('logs/export.log'), `${line}\n`);
  };
  const stages = new Stages(workDirectory, log, fresh);
  const report: Report = {
    version,
    status: 'failed',
    problems: [],
    losses: [],
    tabsToReview: [],
    milliseconds: 0,
    steps: stages.timings,
  };
  try {
    await rm(reportFile, { force: true });
    const toolchain = discoverToolchain(root);
    for (const submodule of ['nesql-exporter@ShadowTheAge', 'gtnh@ShadowTheAge'])
      if (!existsSync(join(root, submodule, '.git')))
        throw new Error('Submodules are missing; run: git submodule update --init --recursive');
    stages.current = 'release';
    const gtnh = await resolveRelease({
      root,
      cacheDirectory,
      version,
      toolchain,
      log,
      archive: values.archive,
    });
    stages.current = 'exporter';
    log('exporter: checking the build for this release');
    const exporter = await buildExporter({ root, cacheDirectory, release: gtnh, toolchain });

    const currentGameKey = await fingerprint(root, {
      files: [
        'tools/data-export/client.ts',
        'tools/data-export/client-options.ts',
        'tools/data-export/split_questbook.py',
        'tests/browser/nei-parity-samples.json',
      ],
      values: [gtnh.archive.sha256, exporter.key, gameArguments(gtnh)],
    });
    const gameKey = values['keep-game'] ? await stages.recordedKey('game') : currentGameKey;
    const exported = [...EXPORT_FILES.map((name) => `export/${name}`), 'export/betterquesting'];
    const pictures = 'tools/multiblocks/pictures.json';
    const pictured = JSON.parse(await readFile(join(root, pictures), 'utf8')) as string[];
    const currentRecordingKey = await fingerprint(root, {
      files: ['tools/data-export/client.ts', 'tools/data-export/client-options.ts', pictures],
      values: [gtnh.archive.sha256, exporter.key, gameArguments(gtnh)],
    });
    const recordingKey =
      values['keep-game'] && !fresh.has('multiblocks')
        ? await stages.recordedKey('multiblocks', currentRecordingKey)
        : currentRecordingKey;
    // The game records them on the way if both are needed.
    const recorded = at('multiblocks.recorded');
    const record = !(await stages.unchanged('multiblocks', recordingKey, ['multiblocks']));
    await rm(recorded, { recursive: true, force: true });
    const game = await stages.run('game', gameKey, exported, async () => {
      await checkResources(workDirectory, { diskGb: 8, ramGb: 3 });
      const result = await runGame(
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
        record ? { directory: recorded, pictures: pictured } : { directory: at('multiblocks') },
      );
      return { ...result, checks: await validateExport(exportDirectory, version, toolchain) };
    });
    const recording = await stages.run('multiblocks', recordingKey, ['multiblocks'], async () => {
      if (isRecorded(recorded)) {
        await rename(recorded, at('multiblocks'));
        const result = await finishedRecording(at('multiblocks'));
        return { ...result, digest: await recordingDigest(at('multiblocks')) };
      }
      await checkResources(workDirectory, { diskGb: 8, ramGb: 3 });
      const result = await runMultiblockGame(
        {
          release: gtnh,
          exporter,
          toolchain,
          root,
          cacheDirectory,
          workDirectory,
          exportDirectory: at('multiblocks'),
          heap: values.heap,
          log,
        },
        pictured,
      );
      return { ...result, digest: await recordingDigest(at('multiblocks')) };
    });
    report.problems = [...game.problems, ...recording.problems];
    report.gameSteps = [...game.steps, ...recording.steps];
    // Outside the step, so correcting this check does not start the game again.
    await assertNativeTabs(exportDirectory);
    const gameOutputs = await stages.outputs('game');
    report.tabsToReview = (await tabsToReview(root, exportDirectory)).map(
      ({ name, reason }) => `${name} (${reason})`,
    );

    await checkResources(workDirectory, { diskGb: 3 });
    const packed = await stages.run(
      'multiblock-pack',
      await fingerprint(root, {
        files: ['tools/multiblocks/build.ts', 'package-lock.json'],
        imports: true,
        values: [recording.digest],
      }),
      ['multiblocks.mpk', 'multiblocks.json'],
      async () => {
        await runScript(
          root,
          toolchain,
          'tools/multiblocks/build.ts',
          [at('multiblocks'), at('multiblocks.mpk'), at('multiblocks.json')],
          at('logs/multiblock-pack.log'),
        );
        return JSON.parse(await readFile(at('multiblocks.json'), 'utf8')) as MultiblockReport;
      },
    );
    report.problems.push(...packed.differences.map(describeDifference));
    // Outside the step, so a difference that was looked at does not pack them again.
    const unknown = newDifferences(
      packed.differences,
      JSON.parse(await readFile(join(root, KNOWN_DIFFERENCES), 'utf8')) as KnownDifference[],
      version,
    );
    if (unknown.length)
      throw new Error(
        `Multiblocks differ from the game in a new way. Fix them, or add them to ` +
          `${KNOWN_DIFFERENCES} with the reason:\n${JSON.stringify(unknown, null, 2)}`,
      );

    const mobs = await stages.run(
      'mobs',
      await fingerprint(root, {
        files: ['tools/mobs/mobPack.ts', 'package-lock.json'],
        imports: true,
        values: [gameOutputs['export/mob-requests.json'], gameOutputs['export/mobs.json']],
      }),
      ['mobs.mpk', 'mob-figures.json'],
      async () => {
        const read = async <T>(name: string) =>
          JSON.parse(await readFile(join(exportDirectory, name), 'utf8')) as T;
        const requests = await read<QuestMobRequests>('mob-requests.json');
        const recording = await read<RawMobs>('mobs.json');
        const pack = packMobs(requests, recording);
        assertEnoughMobs(pack, recording);
        const { parts, infos, problems, recorded } = pack;
        await writeFile(at('mobs.mpk'), encodeParts(parts));
        await writeFile(at('mob-figures.json'), `${JSON.stringify(infos)}\n`);
        return { problems, recorded };
      },
    );
    report.problems.push(...mobs.problems);

    const sidecarOutputs = ['special', 'machine-crafters', 'retained'].map(
      (name) => `sidecar/${name}.json`,
    );
    await stages.run(
      'sidecar',
      await fingerprint(root, {
        files: [
          ...SIDECAR_FILES,
          'tools/data-export/processing.ts',
          'tools/data-export/special.ts',
        ],
        values: [
          version,
          gameOutputs,
          packed.goodsIds,
          (await stages.outputs('mobs'))['mob-figures.json'],
        ],
      }),
      sidecarOutputs,
      () =>
        buildSidecar({
          root,
          exportDirectory,
          output: at('sidecar'),
          version,
          toolchain,
          multiblockItems: packed.goodsIds,
          mobFigures: at('mob-figures.json'),
        }),
    );
    const sidecar = await stages.outputs('sidecar');

    const processed = ['processed/data.bin', 'processed/atlas.png'];
    await stages.run(
      'processor',
      await fingerprint(root, {
        files: PROCESSOR_FILES,
        values: [
          capture(toolchain, 'git', ['rev-parse', 'HEAD'], join(root, 'gtnh@ShadowTheAge')).trim(),
          gameOutputs['export/nesql-db.script'],
          gameOutputs['export/image.zip'],
          sidecar['sidecar/retained.json'],
        ],
      }),
      processed,
      () =>
        runProcessor({
          root,
          exportDirectory,
          retained: at('sidecar/retained.json'),
          workDirectory: at('processor'),
          output: at('processed'),
          toolchain,
          log: at('logs/processor.log'),
        }),
    );

    await stages.run(
      'worn-items',
      await fingerprint(root, {
        files: ['tools/data-export/worn-items.ts'],
        values: [gameOutputs['export/nesql-db.script']],
      }),
      [],
      () => updateWornItems(root, at('export/nesql-db.script')),
    );

    stages.current = 'multiblock-goods';
    const { controllers, others } = await missingMultiblockGoods(at('processed/data.bin'), packed);
    if (controllers.length)
      throw new Error(`The dataset lacks controllers of multiblocks: ${controllers.join(', ')}`);
    for (const id of others)
      report.problems.push({
        subject: id,
        error: 'A multiblock shows it, but the dataset lacks it',
      });

    const layout = await packLayout(root, version);
    const builderKey = await fingerprint(root, {
      files: ['tools/pack-builder/builder.ts', 'package-lock.json'],
      imports: true,
      values: [process.version, process.platform, process.arch],
    });
    const pack = await stages.run(
      'pack',
      await fingerprint(root, {
        files: ['tools/pack-builder/verifier.ts', 'tools/data-export/processing.ts'],
        imports: true,
        values: [
          version,
          builderKey,
          layout,
          await stages.outputs('processor'),
          sidecar['sidecar/special.json'],
          sidecar['sidecar/machine-crafters.json'],
          (await stages.outputs('multiblock-pack'))['multiblocks.mpk'],
          (await stages.outputs('mobs'))['mobs.mpk'],
        ],
      }),
      ['pack', 'shared-layout.json'],
      () =>
        buildDataset({
          root,
          cacheDirectory,
          workDirectory,
          exportDirectory,
          version,
          layout,
          multiblocks: packed.multiblocks,
          mobs: mobs.recorded,
          builderKey,
          toolchain,
          log,
        }),
    );
    report.datasetId = pack.datasetId;
    report.checks = { ...game.checks, ...pack.verification, attempts: game.attempts };

    stages.current = 'checks';
    for (const reference of await referenceSummaries(root, version))
      report.losses.push(
        ...findRegressions(
          pack.summary,
          reference.summary,
          reference.version === version ? SAME_VERSION_TOLERANCE : OTHER_VERSION_TOLERANCE,
        ).map((loss) => `${loss} (compared with ${reference.source})`),
      );
    for (const name of [...pack.unlinkedHandlers, ...pack.unlinkedRecipeTypes])
      report.problems.push({
        subject: `NEI registry ${name}`,
        error: 'No matching recipe type or handler',
      });
    if (report.losses.length && !values['accept-losses'])
      throw new Error(
        `The new dataset has less data than before. Nothing was staged.\n${report.losses.join('\n')}`,
      );

    if (!values['no-stage']) {
      const tool = (stage: string, file: string, args: string[]) =>
        runScript(root, toolchain, file, args, at(`logs/${stage}.log`));
      const store = join(root, 'public/store');
      const stored = (await storedVersions(store)).some(
        (entry) => entry.version.manifest.datasetId === pack.datasetId,
      );
      if (!stored) fresh.add('stage');
      const publish = (stage: string, args: string[]) =>
        tool(stage, 'tools/data-export/publish.ts', ['--mode', stage, ...args]);
      await stages.run('stage', `${pack.datasetId} ${builderKey}`, [], async () => {
        const previews = (await supersededPreviews(root, version)).filter(
          (id) => id !== pack.datasetId,
        );
        // Superseded previews were never public. Their partitions must not bind this pack.
        await removeVersions(store, ({ manifest }) => previews.includes(manifest.datasetId));
        await publish('stage', ['--pack', at('pack')]);
        await mkdir(join(root, SUMMARIES), { recursive: true });
        await writeFile(
          join(root, SUMMARIES, `${version}.json`),
          `${JSON.stringify(pack.summary, null, 2)}\n`,
        );
      });
      report.staged = 'public/store';
      const index = await readVersionsIndex(join(root, 'public'));
      const questbook = (output: string) =>
        buildQuestbook(root, toolchain, [version, workDirectory, pack.datasetId], output);
      // Built next to the run and served by the preview. The site has one questbook
      // per release, tied to its public dataset, so it only changes on activation.
      await stages.run(
        'questbook',
        await fingerprint(root, {
          files: ['tools/questbook/build.ts'],
          imports: true,
          values: [pack.datasetId, gameOutputs],
        }),
        ['questbook'],
        async () => {
          await cp(join(root, 'public/quests'), at('questbook/quests'), { recursive: true });
          await questbook(at('questbook'));
        },
      );
      stages.current = 'browser';
      if (!values['skip-browser']) {
        log('browser: comparing the tabs and pages with the game');
        await tool('browser', 'tools/data-export/browser-check.ts', [version]);
        report.compared = true;
      }
      const published = index.versions.find((entry) => entry.gtnhVersion === version);
      if (values.activate && published?.datasetId !== pack.datasetId) {
        stages.current = 'activate';
        if (report.tabsToReview.length)
          throw new Error(
            `Compare these NEI tabs with the game before making the dataset public ` +
              `(docs/nei-tab-checklist.md): ${report.tabsToReview.join(', ')}`,
          );
        await questbook(join(root, 'public'));
        const epoch = nextRolloutEpoch(index, version);
        await publish('activate', [
          ...['--dataset', pack.datasetId],
          ...(epoch === undefined ? [] : ['--rollout-epoch', String(epoch)]),
        ]);
        report.activated = true;
      }
    }
    report.status = 'complete';
  } catch (error) {
    report.failedStep = stages.current;
    report.error = error instanceof Error ? error.message : String(error);
    if (error instanceof Error) report.stack = error.stack;
  } finally {
    report.milliseconds = Date.now() - started;
    await writeFile(reportFile, `${JSON.stringify(report, null, 2)}\n`);
    await release();
  }

  log('');
  for (const { stage, milliseconds, reused } of stages.timings)
    log(`  ${stage.padEnd(15)} ${reused ? 'reused' : formatDuration(milliseconds)}`);
  for (const problem of report.problems) log(`  problem in ${problem.subject}: ${problem.error}`);
  if (report.tabsToReview.length)
    log(
      `  ${report.tabsToReview.length} NEI tabs need a comparison with the game: ` +
        `npm run nei:review -- ${version}`,
    );
  if (report.status === 'failed') {
    log(`FAILED in ${report.failedStep}: ${report.error}`);
    log(`Run the same command again to continue. Report: ${relative(root, reportFile)}`);
    return 1;
  }
  log(
    `Dataset ${report.datasetId} is built and verified` +
      `${report.staged ? ` and staged in ${report.staged}` : ''}` +
      `${report.activated ? ' and public' : ''}. Report: ${relative(root, reportFile)}`,
  );
  return 0;
}

process.exitCode = await main();
