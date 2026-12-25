/** A shared store on disk. */
import { createHash } from 'node:crypto';
import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import {
  STORE_VERSION,
  sheetPath,
  type StoreVersion,
} from '../../src/lib/dataset/store/storeFormat';
import { StoreReader } from '../../src/lib/dataset/store/storeReader';

export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export interface StoredVersion {
  /** File name of the description. */
  name: string;
  version: StoreVersion;
}

/** Every version in a store, published or staged. */
export async function storedVersions(directory: string): Promise<StoredVersion[]> {
  const names = (await readdir(directory)).filter((name) => name.endsWith('.json')).sort();
  return Promise.all(
    names.map(async (name) => {
      const text = await readFile(join(directory, name), 'utf8');
      // Every file is moved here complete, but copying and Git can still damage one.
      if (sha256(Buffer.from(text)).slice(0, 12) !== name.split('.').at(-2))
        throw new Error(`Damaged store file ${join(directory, name)}`);
      const version = JSON.parse(text) as StoreVersion;
      if (version.storeVersion !== STORE_VERSION) throw new Error(`Unsupported store file ${name}`);
      return { name, version };
    }),
  );
}

/**
 * The versions a new one with icons of this size continues, in build order. The
 * last one still names the versions that were removed since.
 */
export function lineOf(stored: readonly StoredVersion[], iconSize: number): StoreVersion[] {
  const versions = stored.map(({ version }) => version);
  const head = versions
    .filter((version) => version.iconSize === iconSize)
    .sort((left, right) => right.line.length - left.line.length)[0];
  return (head?.line ?? []).flatMap(
    (name) => versions.find(({ line }) => line.at(-1) === name) ?? [],
  );
}

export function openStore(directory: string, version: StoreVersion) {
  const files = new Map<string, Promise<FileHandle>>();
  const reader = new StoreReader(version, {
    async read({ file, offset, length, sha256: expected }) {
      const { name } = version.files[file]!;
      if (!files.has(name)) files.set(name, open(join(directory, name)));
      const bytes = new Uint8Array(length);
      await (await files.get(name)!).read(bytes, 0, length, offset);
      if (sha256(bytes) !== expected) throw new Error(`Damaged data in ${name}`);
      return bytes;
    },
    decompress: (frame) => new Uint8Array(zstdDecompressSync(frame)),
  });
  const close = async () => {
    for (const file of files.values()) await (await file).close();
  };
  return { reader, close };
}

/** Puts a complete file into the store: a killed run never leaves a part of one there. */
export async function placeFile(
  file: string,
  bytes: Uint8Array | string,
  workFolder: string,
): Promise<void> {
  await mkdir(workFolder, { recursive: true });
  const made = join(workFolder, basename(file));
  await writeFile(made, bytes);
  await mkdir(dirname(file), { recursive: true });
  await rename(made, file);
}

/** Removes versions. Their data stays while other versions build on it. */
export async function removeVersions(
  directory: string,
  remove: (version: StoreVersion) => boolean,
): Promise<string[]> {
  const removed = (await storedVersions(directory)).filter(({ version }) => remove(version));
  for (const { name } of removed) await rm(join(directory, name));
  if (removed.length) await pruneStore(directory);
  return removed.map(({ version }) => version.manifest.datasetId);
}

/** Removes files that no version uses, also the `.pixels` that killed runs once left here. */
export async function pruneStore(directory: string): Promise<number> {
  const stored = await storedVersions(directory);
  const used = new Set(
    stored.flatMap(({ version }) => [
      ...version.files.map(({ name }) => name),
      ...version.sheets.map(sheetPath),
    ]),
  );
  const present = [
    ...(await readdir(directory)).filter((name) => /\.(?:data|pixels)$/.test(name)),
    ...(await readdir(join(directory, 'icons'))).map((name) => `icons/${name}`),
  ];
  const unused = present.filter((name) => !used.has(name));
  for (const name of unused) await rm(join(directory, name));
  return unused.length;
}

export async function inParallel<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await work(items[index]!);
      }
    }),
  );
  return results;
}

/** Yields what `load` returns for each item, in order, with some of the next ones under way. */
export async function* readAhead<T, R>(
  items: readonly T[],
  ahead: number,
  load: (item: T) => Promise<R>,
): AsyncGenerator<[T, R]> {
  const loading: Array<Promise<R>> = [];
  for (const [index, item] of items.entries()) {
    while (loading.length < ahead && index + loading.length < items.length) {
      const next = load(items[index + loading.length]!);
      // It is awaited below, unless an earlier one fails first.
      next.catch(() => undefined);
      loading.push(next);
    }
    yield [item, await loading.shift()!];
  }
}
