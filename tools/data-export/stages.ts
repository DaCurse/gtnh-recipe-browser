import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { preProcessFile } from 'typescript';
import { sha256File } from './lib';

/** Follow local imports, so editing a helper also invalidates what uses it. */
async function withLocalImports(root: string, files: readonly string[]): Promise<string[]> {
  const paths = new Set(files.map((file) => file.replaceAll('\\', '/')));
  for (const path of paths) {
    if (!path.endsWith('.ts')) continue;
    const source = await readFile(join(root, path), 'utf8');
    for (const { fileName } of preProcessFile(source, true, true).importedFiles) {
      if (!fileName.startsWith('.')) continue;
      const base = resolve(root, dirname(path), fileName);
      const found = [`${base}.ts`, join(base, 'index.ts'), base].find(existsSync);
      if (found) paths.add(relative(root, found).replaceAll('\\', '/'));
    }
  }
  return [...paths].sort();
}

/** Identity of a step: the code that performs it plus everything it reads. */
export async function fingerprint(
  root: string,
  inputs: { files: readonly string[]; imports?: boolean; values: unknown },
): Promise<string> {
  const hash = createHash('sha256').update(JSON.stringify(inputs.values));
  const files = inputs.imports ? await withLocalImports(root, inputs.files) : inputs.files;
  for (const file of files)
    hash
      .update(`\0${file}\0`)
      .update(await readFile(join(root, file), 'utf8').then((text) => text.replace(/\r\n/g, '\n')));
  return hash.digest('hex');
}

interface StageRecord<T> {
  key: string;
  milliseconds: number;
  finishedAt: string;
  outputs: Record<string, string>;
  result: T;
}

export interface StageTiming {
  stage: string;
  milliseconds: number;
  reused: boolean;
}

/**
 * Runs steps whose inputs changed and reuses the rest. A step counts as done
 * only when its record exists and every output still has the recorded hash, so
 * an interrupted run continues by running the same command again.
 */
export class Stages {
  readonly timings: StageTiming[] = [];
  current = 'start';

  constructor(
    private readonly directory: string,
    private readonly log: (message: string) => void,
    private readonly fresh: ReadonlySet<string> = new Set(),
  ) {}

  async run<T>(
    stage: string,
    key: string,
    /** Work-directory files this step creates. They are deleted before it runs. */
    outputs: readonly string[],
    work: () => Promise<T>,
  ): Promise<T> {
    this.current = stage;
    const record = join(this.directory, 'stages', `${stage}.json`);
    const done = this.fresh.has(stage) ? undefined : await this.read<T>(record, key, outputs);
    if (done) {
      this.timings.push({ stage, milliseconds: 0, reused: true });
      this.log(`${stage}: unchanged, reusing the previous result`);
      return done.result;
    }
    this.log(`${stage}: started`);
    const started = performance.now();
    await rm(record, { force: true });
    for (const output of outputs)
      await rm(join(this.directory, output), {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 500,
      });
    const result = await work();
    const hashes: Record<string, string> = {};
    for (const output of outputs)
      hashes[output] = await sha256File(join(this.directory, output)).catch((error) => {
        // Directories are immutable content-addressed packs with their own verification.
        if ((error as NodeJS.ErrnoException).code === 'EISDIR') return 'directory';
        throw error;
      });
    const milliseconds = Math.round(performance.now() - started);
    await mkdir(dirname(record), { recursive: true });
    const value: StageRecord<T> = {
      key,
      milliseconds,
      finishedAt: new Date().toISOString(),
      outputs: hashes,
      result,
    };
    await writeFile(`${record}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
    await rename(`${record}.tmp`, record);
    this.timings.push({ stage, milliseconds, reused: false });
    this.log(`${stage}: finished in ${formatDuration(milliseconds)}`);
    return result;
  }

  /** Whether a step would reuse its previous result. */
  async unchanged(stage: string, key: string, outputs: readonly string[]): Promise<boolean> {
    const record = join(this.directory, 'stages', `${stage}.json`);
    return !this.fresh.has(stage) && (await this.read(record, key, outputs)) !== undefined;
  }

  /** The key a step last finished with, for keeping its result after a tool changed. */
  async recordedKey(stage: string, otherwise?: string): Promise<string> {
    const path = join(this.directory, 'stages', `${stage}.json`);
    if (!existsSync(path) && otherwise !== undefined) return otherwise;
    if (!existsSync(path)) throw new Error(`There is no finished ${stage} step to keep`);
    return (JSON.parse(await readFile(path, 'utf8')) as StageRecord<unknown>).key;
  }

  /** Recorded hashes of a finished step, used in the keys of later steps. */
  async outputs(stage: string): Promise<Record<string, string>> {
    const text = await readFile(join(this.directory, 'stages', `${stage}.json`), 'utf8');
    return (JSON.parse(text) as StageRecord<unknown>).outputs;
  }

  private async read<T>(
    path: string,
    key: string,
    outputs: readonly string[],
  ): Promise<StageRecord<T> | undefined> {
    if (!existsSync(path)) return undefined;
    const record = JSON.parse(await readFile(path, 'utf8')) as StageRecord<T>;
    if (record.key !== key) return undefined;
    for (const output of outputs) {
      const target = join(this.directory, output);
      if (!existsSync(target)) return undefined;
      if (record.outputs[output] === 'directory') continue;
      if ((await sha256File(target)) !== record.outputs[output]) return undefined;
    }
    return record;
  }
}

export function formatDuration(milliseconds: number): string {
  const seconds = Math.round(milliseconds / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}
