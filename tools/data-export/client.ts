import { existsSync } from 'node:fs';
import {
  copyFile,
  cp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { questMobRequests } from '../questbook/mobs';
import { questItemReferences } from '../questbook/references';
import { createLaunchPlan, launchRuntime, resolveRuntime } from './direct-runtime';
import type { ExporterBuild } from './exporter-build';
import { directoryDigest, isGtnh28 } from './lib';
import { ensureShadowUi, type Release } from './release';
import { formatDuration } from './stages';
import { capture, type Toolchain } from './toolchain';
import { unpack } from './unpack';

const REPOSITORY = 'browser-export';
/** Exit codes set by ExportProgress.java. */
const EXIT_REASONS: Record<number, string> = {
  71: 'the export stopped making progress',
  72: 'the exporter reported a failure',
  73: 'the export command disappeared',
};
/** The client writes a heartbeat every two seconds, even while it is busy. */
const HEARTBEAT_LIMIT_MS = 120_000;
/** Mods load before the exporter can write its first heartbeat. */
const FIRST_HEARTBEAT_LIMIT_MS = 10 * 60_000;
/** Far above any healthy run; stalls are caught within minutes. */
const RUN_LIMIT_MS = 60 * 60_000;

/** Files kept from a run. The client itself is deleted afterwards. */
export const EXPORT_FILES = [
  'nesql-db.script',
  'image.zip',
  'browser-nei-special.json',
  'browser-quest-items.json',
  'native-nei-handlers.json',
  'nei-reference.json',
  'quest-item-requests.json',
  'mob-requests.json',
  'mobs.json',
  'InfernalMobs.cfg',
] as const;

interface ExportProblem {
  subject: string;
  error: string;
}

interface AutomationStatus {
  phase: string;
  message?: string;
  error?: string;
  steps?: Array<{ step: string; milliseconds: number }>;
  problems?: ExportProblem[];
}

interface Heartbeat {
  step: string;
  idleSeconds: number;
  heapMegabytes: number;
}

export interface GameRun {
  problems: ExportProblem[];
  steps: Array<{ step: string; milliseconds: number }>;
  attempts: number;
}

export interface ClientOptions {
  release: Release;
  exporter: ExporterBuild;
  toolchain: Toolchain;
  root: string;
  cacheDirectory: string;
  workDirectory: string;
  /** Collected files go here. */
  exportDirectory: string;
  heap: string;
  log: (message: string) => void;
}

/** Where the multiblocks go, and the controllers of those to photograph in the game. */
interface MultiblockRecording {
  directory: string;
  pictures: readonly string[];
}

function recordingArguments({ directory, pictures }: MultiblockRecording): string[] {
  return [
    `-Dnesql.multiblocks.directory=${directory}`,
    `-Dnesql.multiblocks.pictures=${pictures.join('|')}`,
  ];
}

const RECORDING_REPORT = 'report.json';

/** The items that the multiblocks of a recording show. */
const RECORDING_GOODS = 'goods.json';

/** Whether the client recorded everything. It writes the report last. */
export const isRecorded = (directory: string) => existsSync(join(directory, RECORDING_REPORT));

/** The data of a recording, without how long it took and its pictures for comparison. */
export const recordingDigest = (directory: string) =>
  directoryDigest(directory, (name) => name !== RECORDING_REPORT && !name.startsWith('pictures/'));

/** What a recording reported. */
export async function finishedRecording(directory: string, attempts = 1): Promise<GameRun> {
  const file = join(directory, RECORDING_REPORT);
  const report = JSON.parse(await readFile(file, 'utf8')) as Omit<GameRun, 'attempts'>;
  return { ...report, attempts };
}

async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch {
    // Missing, or caught in the middle of an atomic replacement.
    return undefined;
  }
}

async function removeTree(path: string): Promise<void> {
  // Virus scanners can briefly hold files the client just wrote.
  await rm(path, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}

/**
 * Keep the quest files and their artwork. Both quest formats end up as the
 * same folder of typed quest files.
 */
async function collectQuests(options: ClientOptions, gameDirectory: string): Promise<string> {
  const source = join(gameDirectory, 'config/betterquesting');
  const target = join(options.exportDirectory, 'betterquesting');
  await mkdir(target);
  await cp(join(source, 'resources'), join(target, 'resources'), { recursive: true });
  const quests = join(target, 'DefaultQuests');
  if (existsSync(join(source, 'DefaultQuests')))
    await cp(join(source, 'DefaultQuests'), quests, { recursive: true });
  else if (existsSync(join(source, 'DefaultQuests.json.gz')))
    capture(options.toolchain, options.toolchain.python, [
      join(options.root, 'tools/data-export/split_questbook.py'),
      join(source, 'DefaultQuests.json.gz'),
      quests,
    ]);
  else throw new Error('The client has neither a DefaultQuests folder nor DefaultQuests.json.gz');
  return quests;
}

async function prepareClient(options: ClientOptions): Promise<string> {
  const { release, exporter } = options;
  const client = join(options.workDirectory, 'client');
  const staging = `${client}.preparing`;
  await removeTree(client);
  await removeTree(staging);
  await mkdir(staging, { recursive: true });
  await unpack(release.archive.path, staging);
  await rename(join(staging, release.root), client);
  await removeTree(staging);
  const game = join(client, '.minecraft');
  const mods = join(game, 'mods');
  const bugTorch = (await readdir(mods)).filter((name) => /^bugtorch-.*\.jar$/i.test(name));
  for (const name of bugTorch) await rm(join(mods, name));
  for (const jar of [exporter.mainJar, exporter.dependenciesJar])
    await copyFile(jar, join(mods, basename(jar)));
  return client;
}

function describe(status: AutomationStatus | undefined, exitCode: number | null | undefined) {
  const reason = EXIT_REASONS[exitCode ?? -1] ?? `the client exited with code ${String(exitCode)}`;
  return status?.error ? `${reason}: ${status.message}\n${status.error}` : reason;
}

async function attempt(
  options: ClientOptions,
  client: string,
  jvmArguments: readonly string[],
  number: number,
  /** The step it runs for, in the log and in the name of the client's own log. */
  step = 'game',
): Promise<{ status: AutomationStatus } | { failure: string; step?: string }> {
  const { toolchain, workDirectory } = options;
  const statusDirectory = join(workDirectory, 'client-status');
  const statusFile = join(statusDirectory, 'status.json');
  const heartbeatFile = join(statusDirectory, 'heartbeat.json');
  await removeTree(statusDirectory);
  await mkdir(statusDirectory, { recursive: true });
  await removeTree(join(client, '.minecraft/nesql'));
  await removeTree(join(client, '.minecraft/saves/browser-export-world'));
  for (const name of ['native-nei-handlers.json', 'nei-reference.json', 'mobs.json'])
    await rm(join(options.exportDirectory, name), { force: true });
  const runtime = await resolveRuntime({
    root: client,
    cacheDirectory: join(options.cacheDirectory, 'runtime'),
    extractNatives: true,
  });
  runtime.jvmArgs.push(
    `-javaagent:${options.exporter.agentJar}`,
    '-Xms2G',
    `-Xmx${options.heap}`,
    // GTNH 2.8 keeps more at once than the parallel collector has room for.
    isGtnh28(options.release.version) ? '-XX:+UseG1GC' : '-XX:+UseParallelGC',
    '-Djava.awt.headless=false',
    '-Djava.net.preferIPv4Stack=true',
    // StillClock.java makes Java's random numbers repeat themselves.
    '--add-opens=java.base/java.util=ALL-UNNAMED',
    // ContentKey.java compares the filters that Java's own functions join.
    '--add-opens=java.base/java.util.function=ALL-UNNAMED',
    '-Dnesql.automation.enabled=true',
    `-Dnesql.automation.repository=${REPOSITORY}`,
    `-Dnesql.automation.status=${statusFile}`,
    `-Dnesql.automation.parent=${process.pid}`,
    ...jvmArguments,
  );
  const logFile = join(workDirectory, 'logs', `${step === 'game' ? 'client' : step}-${number}.log`);
  await mkdir(dirname(logFile), { recursive: true });
  const abort = new AbortController();
  const launch = launchRuntime(
    createLaunchPlan(runtime, {
      java: toolchain.java,
      xvfbArgs: ['-a', '--server-args=-screen 0 1280x720x24'],
      timeoutMs: RUN_LIMIT_MS,
      logFile,
    }),
    { env: toolchain.environment, signal: abort.signal },
  );
  let exited = false;
  const finished = launch.finally(() => {
    exited = true;
  });
  // A rejected launch is reported by the await below, not as an unhandled rejection.
  finished.catch(() => undefined);
  const started = Date.now();
  let shown = '';
  let lastBeat = started;
  let killed: string | undefined;
  while (!exited) {
    await Promise.race([finished.catch(() => undefined), delay(2_000)]);
    const beatTime = (await stat(heartbeatFile).catch(() => undefined))?.mtimeMs;
    if (beatTime) lastBeat = Math.max(lastBeat, beatTime);
    const beat = await readJson<Heartbeat>(heartbeatFile);
    // Handlers report hundreds of steps; the log shows them as one.
    const current =
      beat?.step.replace(/^handler .*/, 'nei-handlers').replace(/^multiblock .*/, 'recording') ??
      '';
    if (current && current !== shown) {
      shown = current;
      options.log(
        `${step}: ${shown} (${formatDuration(Date.now() - started)}, ${beat!.heapMegabytes} MB heap)`,
      );
    }
    const silence = Date.now() - lastBeat;
    if (
      !killed &&
      !exited &&
      silence > (beatTime ? HEARTBEAT_LIMIT_MS : FIRST_HEARTBEAT_LIMIT_MS)
    ) {
      killed = `the client stopped responding ${beatTime ? `during "${beat?.step}"` : 'while loading mods'}`;
      abort.abort();
    }
  }
  const exit = await finished;
  const status = await readJson<AutomationStatus>(statusFile);
  // The client says so once every file is on disk. Windows may still stop it while it closes,
  // which GTNH 2.8.0 does every time.
  if (!killed && status?.phase === 'complete') return { status };
  const heartbeat = await readJson<Heartbeat>(heartbeatFile);
  const threads = join(statusDirectory, 'stalled-threads.txt');
  if (existsSync(threads))
    await copyFile(threads, join(workDirectory, 'logs', `stalled-threads-${number}.txt`));
  return {
    failure:
      `${killed ?? describe(status, exit.exitCode)}` +
      `${heartbeat ? ` (last step: ${heartbeat.step})` : ''}; log: ${logFile}`,
    step: heartbeat?.step,
  };
}

/** Everything about the launch that changes what the client exports. */
export function gameArguments(release: Release): string[] {
  return [
    `-Dnesql.special.gtnhVersion=${release.version}`,
    ...release.compileMods
      .filter((mod) => !mod.forcedCoordinate)
      .map((mod) => `-Dnesql.special.mod.${mod.modId}=${mod.version}`),
  ];
}

/** Gives a new client the assets an earlier one downloaded. */
async function restoreAssets(
  options: ClientOptions,
  game: string,
): Promise<{ keep: () => Promise<void> }> {
  const cache = join(options.cacheDirectory, 'asset-director', options.release.archive.sha256);
  const assets = join(game, 'assets/asset_director');
  if (existsSync(cache)) await cp(cache, assets, { recursive: true });
  return {
    keep: async () => {
      if (!existsSync(assets) || existsSync(cache)) return;
      await cp(assets, `${cache}.tmp`, {
        recursive: true,
        filter: (path) => !path.endsWith('.part'),
      });
      await rename(`${cache}.tmp`, cache);
    },
  };
}

/**
 * Start a fresh client that only records multiblocks into the export folder.
 * It also saves the game's own pictures of some. A run that fails is repeated
 * once.
 */
export async function runMultiblockGame(
  options: ClientOptions,
  pictures: readonly string[],
): Promise<GameRun> {
  const recording = { directory: options.exportDirectory, pictures };
  options.log('multiblocks: unpacking a disposable client');
  const client = await prepareClient(options);
  try {
    const assets = await restoreAssets(options, join(client, '.minecraft'));
    const failures: string[] = [];
    for (let number = 1; number <= 2; number++) {
      await removeTree(options.exportDirectory);
      await mkdir(options.exportDirectory, { recursive: true });
      const outcome = await attempt(
        options,
        client,
        [
          ...gameArguments(options.release),
          ...recordingArguments(recording),
          '-Dnesql.multiblocks.only=true',
        ],
        number,
        'multiblocks',
      );
      await assets.keep();
      if ('status' in outcome) return finishedRecording(options.exportDirectory, number);
      failures.push(`Attempt ${number}: ${outcome.failure}`);
      options.log(`multiblocks: attempt ${number} failed, ${outcome.failure.split('\n')[0]}`);
    }
    throw new Error(`Recording the multiblocks failed twice.\n${failures.join('\n')}`);
  } finally {
    await removeTree(client);
  }
}

/**
 * Start a fresh client, let it export itself, collect the files and delete it.
 * A run that fails is repeated once. If it hung inside one NEI handler, the
 * second attempt skips that handler's lookup and reports it as a problem. With
 * pictures, the same client records the multiblocks first, and the second
 * attempt keeps a finished recording. Otherwise the folder has an earlier one.
 */
export async function runGame(
  options: ClientOptions,
  multiblocks: { directory: string; pictures?: readonly string[] },
): Promise<GameRun> {
  const { directory, pictures } = multiblocks;
  const recording = pictures && { directory, pictures };
  const { exportDirectory, workDirectory } = options;
  await removeTree(exportDirectory);
  await mkdir(exportDirectory, { recursive: true });
  options.log('game: unpacking a disposable client');
  const client = await prepareClient(options);
  const game = join(client, '.minecraft');
  const assets = await restoreAssets(options, game);
  const quests = await collectQuests(options, game);
  const references = await questItemReferences(quests);
  if (!references.length) throw new Error('The client contains no quest item references');
  await writeFile(
    join(exportDirectory, 'quest-item-requests.json'),
    `${JSON.stringify({ schemaVersion: 1, version: options.release.version, references })}\n`,
  );
  await writeFile(
    join(exportDirectory, 'mob-requests.json'),
    `${JSON.stringify({ schemaVersion: 1, version: options.release.version, ...(await questMobRequests(quests)) })}\n`,
  );
  const skipFile = join(workDirectory, 'skipped-lookups.txt');
  await rm(skipFile, { force: true });
  const jvmArguments = [
    ...gameArguments(options.release),
    `-Dnesql.botania.snapshot=${join(exportDirectory, 'native-nei-handlers.json')}`,
    `-Dnesql.nei.pages=${join(exportDirectory, 'nei-pages')}`,
    `-Dnesql.nei.reference=${join(exportDirectory, 'nei-reference.json')}`,
    `-Dnesql.nei.samples=${join(options.root, 'tests/browser/nei-parity-samples.json')}`,
    `-Dnesql.quest.root=${quests}`,
    `-Dnesql.multiblocks.goods=${join(directory, RECORDING_GOODS)}`,
    `-Dnesql.mobs.requests=${join(exportDirectory, 'mob-requests.json')}`,
    `-Dnesql.mobs.output=${join(exportDirectory, 'mobs.json')}`,
    `-Dnesql.mobs.pictures=${join(exportDirectory, 'mob-pictures')}`,
  ];
  // Only new tab artwork needs it, so a dataset can do without.
  await ensureShadowUi(options.root, options.cacheDirectory).then(
    (pack) =>
      jvmArguments.push(
        `-Dnesql.nei.art=${join(exportDirectory, 'nei-art')}`,
        `-Dnesql.nei.artPack=${pack}`,
      ),
    (error: unknown) => options.log(`game: no NEI artwork, ${String(error)}`),
  );
  const failures: string[] = [];
  let recordingArgs = recording ? recordingArguments(recording) : [];
  for (let number = 1; number <= 2; number++) {
    if (recording && !isRecorded(recording.directory)) await removeTree(recording.directory);
    const outcome = await attempt(options, client, [...jvmArguments, ...recordingArgs], number);
    // Downloads made by the client are worth keeping even when the export fails.
    await assets.keep();
    if ('status' in outcome) {
      const repository = join(game, 'nesql', REPOSITORY);
      for (const name of [
        'nesql-db.script',
        'image.zip',
        'browser-nei-special.json',
        'browser-quest-items.json',
      ])
        await rename(join(repository, name), join(exportDirectory, name));
      await copyFile(
        join(game, 'config/InfernalMobs.cfg'),
        join(exportDirectory, 'InfernalMobs.cfg'),
      );
      await removeTree(client);
      return {
        problems: outcome.status.problems ?? [],
        steps: outcome.status.steps ?? [],
        attempts: number,
      };
    }
    failures.push(`Attempt ${number}: ${outcome.failure}`);
    options.log(`game: attempt ${number} failed, ${outcome.failure.split('\n')[0]}`);
    // The export comes first. A recording that failed gets a run of its own.
    if (outcome.step?.startsWith('multiblock') || (recording && isRecorded(recording.directory)))
      recordingArgs = [];
    const hung = /^handler (.*)$/s.exec(outcome.step ?? '')?.[1];
    if (hung) {
      await writeFile(skipFile, `${hung}\n`);
      if (!jvmArguments.some((value) => value.startsWith('-Dnesql.nei.skipLookupFile=')))
        jvmArguments.push(`-Dnesql.nei.skipLookupFile=${skipFile}`);
    }
  }
  await removeTree(client);
  throw new Error(`The game export failed twice.\n${failures.join('\n')}`);
}
