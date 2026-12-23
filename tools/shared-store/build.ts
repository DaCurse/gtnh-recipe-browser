/**
 * Builds a shared store from the published datasets.
 *
 *   npx tsx tools/shared-store/build.ts <output> <line> [<line> ...]
 *
 * A line is a comma-separated list of versions that share goods numbers, icons
 * and data: `2.9.3,2.9.2,2.9.1`. The first is complete and the others build on
 * it, so start with the newest version and add later releases at the end.
 *
 * With `--stills=<store>`, items that move show one picture in all versions of
 * a line, unless they were redrawn. The pictures are chosen from an exact store of the same lines.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { constants, zstdCompress } from 'node:zlib';
import { cachedIconLibrary, type VersionIcons } from './buildIcons';
import { encodeColumns } from './columns';
import { PublishedDataset, compareGoodsIds } from './published';
import { openStore } from './openStore';
import { chooseStills } from './stills';
import type { IconPackEntry, StoreFile, StorePart, StoreVersion } from './storeFormat';

const run = promisify(execFile);
const compress = promisify(zstdCompress);
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const LEVEL = Number(process.env.STORE_LEVEL ?? 19);
/** A part is compressed against an older one only if that makes it this much smaller. */
const LARGEST_DELTA = 0.6;
/** How many older parts a reader needs at most for one part. */
const MAX_PREFIXES = Number(process.env.STORE_PREFIXES ?? 2);
const NO_GOODS = { ids: [], numbers: new Map<string, number>() };

interface BuiltPart extends Omit<StorePart, 'prefix' | 'file'> {
  file: string;
  prefix?: BuiltPart;
}

async function zstd(bytes: Uint8Array, prefix?: Uint8Array): Promise<Buffer> {
  const { ZSTD_c_compressionLevel, ZSTD_c_windowLog, ZSTD_c_enableLongDistanceMatching } =
    constants;
  return compress(bytes, {
    params: {
      [ZSTD_c_compressionLevel]: LEVEL,
      [ZSTD_c_windowLog]: 26,
      ...(prefix ? { [ZSTD_c_enableLongDistanceMatching]: 1 } : {}),
    },
    pledgedSrcSize: bytes.length,
    ...(prefix ? { dictionary: prefix } : {}),
  } as Parameters<typeof compress>[1]);
}

async function inParallel<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>) {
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

/** Numbers goods and groups. Later versions append theirs, so numbers never change. */
async function numberGoods(datasets: readonly PublishedDataset[]): Promise<string[][]> {
  const known = new Set<string>();
  const added: string[][] = [];
  for (const dataset of datasets) {
    const { catalogAssets, ingredientGroupShards } = dataset.manifest;
    const goods = await dataset.shards(catalogAssets.filter(({ role }) => role === 'goods'));
    const groups = await dataset.shards(ingredientGroupShards);
    const ids = [...goods.map((shard) => shard.goods), ...groups.map((s) => s.ingredientGroups)]
      .flatMap((records) => (records as Array<{ id: string }>).map(({ id }) => id))
      .filter((id) => !known.has(id))
      .sort(compareGoodsIds);
    ids.forEach((id) => known.add(id));
    added.push(ids);
  }
  return added;
}

async function readStills(store: string, versions: readonly string[]) {
  const stores = await Promise.all(versions.map((version) => openStore(store, version)));
  const stills = await chooseStills(stores.map(({ reader }) => reader));
  await Promise.all(stores.map(({ close }) => close()));
  console.log(`${stills.length} pictures of moving items reuse one of another version`);
  return stills;
}

async function buildLine(
  publicDirectory: string,
  output: string,
  versions: readonly string[],
  exactStore?: string,
) {
  const work = join(output, 'work');
  const processes = Math.max(1, Math.floor(availableParallelism() / 2));
  const datasets = await Promise.all(
    versions.map((version) => PublishedDataset.open(publicDirectory, version)),
  );
  const library = await cachedIconLibrary(
    datasets,
    work,
    processes,
    exactStore ? await readStills(exactStore, versions) : [],
  );
  const added = await numberGoods(datasets);
  const goodsFile = join(work, `goods-${versions[0]}.json`);
  await writeFile(goodsFile, JSON.stringify(added.flat()));

  // One process per version, because each holds a whole decoded dataset.
  await inParallel(versions, 3, async (version) => {
    await run(
      process.execPath,
      [
        '--import',
        'tsx',
        join(import.meta.dirname, 'buildParts.ts'),
        publicDirectory,
        version,
        goodsFile,
        join(work, `icons-${versions[0]}.json`),
        join(work, version),
      ],
      { maxBuffer: 1 << 26 },
    );
  });

  const built = new Map<string, Array<{ part: BuiltPart; raw: Uint8Array; depth: number }>>();
  const immutable: BuiltPart[] = [];
  for (const [position, version] of versions.entries()) {
    const index = JSON.parse(await readFile(join(work, `${version}.json`), 'utf8')) as Array<
      [string, number]
    >;
    const columns = await open(join(work, `${version}.columns`));
    let offset = 0;
    const jobs = index.map(([key, size]) => ({ key, size, start: (offset += size) - size }));
    const compressed = await inParallel(jobs, processes, async ({ key, size, start }) => {
      const raw = new Uint8Array(size);
      await columns.read(raw, 0, size, start);
      const alone = await zstd(raw);
      let best = { bytes: alone, prefix: undefined as BuiltPart | undefined, depth: 0 };
      if (key !== 'start')
        for (const older of built.get(key) ?? []) {
          if (older.depth >= MAX_PREFIXES) continue;
          const bytes = await zstd(raw, older.raw);
          if (bytes.length < best.bytes.length && bytes.length < alone.length * LARGEST_DELTA)
            best = { bytes, prefix: older.part, depth: older.depth + 1 };
        }
      return { key, raw, ...best };
    });
    await columns.close();

    const chunks: Uint8Array[] = [];
    let length = 0;
    const dataFile = `${version}.data`;
    const add = (key: string, raw: Uint8Array, bytes: Uint8Array, prefix?: BuiltPart) => {
      const part: BuiltPart = {
        key,
        file: dataFile,
        offset: length,
        length: bytes.length,
        size: raw.length,
        sha256: sha256(bytes),
        ...(prefix ? { prefix } : {}),
      };
      chunks.push(bytes);
      length += bytes.length;
      return part;
    };
    const icons: VersionIcons = library.versions[position]!;
    const ids = encodeColumns(added[position]!, NO_GOODS);
    immutable.push(add(`ids:${version}`, ids, await zstd(ids)));
    const parts = compressed.map(({ key, raw, bytes, prefix, depth }) => {
      const part = add(key, raw, bytes, prefix);
      const candidates = built.get(key) ?? [];
      // A complete part and the newest one are enough as prefixes for later versions.
      const kept = prefix ? candidates.filter((older) => older.depth === 0) : [];
      built.set(key, [...kept, { part, raw, depth }]);
      return part;
    });
    const packs = icons.packs.map((pack): IconPackEntry => ({
      length: pack.length,
      sha256: sha256(pack),
    }));
    const packIndex = encodeColumns(packs, NO_GOODS);
    immutable.push(add(`packs:${version}`, packIndex, await zstd(packIndex)));
    await writeFile(join(output, dataFile), Buffer.concat(chunks));
    await writeFile(join(output, `${version}.icons`), Buffer.concat(icons.packs));
    await rm(join(work, `${version}.columns`));
    await rm(join(work, `${version}.json`));

    const files: StoreFile[] = [];
    const fileNumbers = new Map<string, number>();
    const fileNumber = async (name: string) => {
      let number = fileNumbers.get(name);
      if (number === undefined) {
        fileNumbers.set(name, (number = files.length));
        const file = await open(join(output, name));
        files.push({ name, bytes: (await file.stat()).size });
        await file.close();
      }
      return number;
    };
    const listed: StorePart[] = [];
    const numbers = new Map<BuiltPart, number>();
    const list = async (part: BuiltPart, key: string): Promise<number> => {
      const prefix = part.prefix && (numbers.get(part.prefix) ?? (await list(part.prefix, '')));
      const number = listed.length;
      numbers.set(part, number);
      const { offset, length, size, sha256 } = part;
      listed.push({
        key,
        file: await fileNumber(part.file),
        offset,
        length,
        size,
        sha256,
        ...(prefix === undefined ? {} : { prefix }),
      });
      return number;
    };
    for (const part of [...immutable, ...parts]) await list(part, part.key);
    const line = versions.slice(0, position + 1);
    const lineIcons = [];
    for (const [index, name] of line.entries()) {
      const { first, count } = library.versions[index]!;
      lineIcons.push({ file: await fileNumber(`${name}.icons`), first, count });
    }
    const description: StoreVersion = {
      storeVersion: 1,
      version,
      datasetId: datasets[position]!.manifest.datasetId,
      line,
      files,
      parts: listed,
      iconSize: library.size,
      icons: lineIcons,
    };
    await writeFile(join(output, `${version}.json`), JSON.stringify(description));
    const deltas = parts.filter(({ prefix }) => prefix).length;
    console.log(
      `${version}: data ${(length / 1e6).toFixed(2)} MB, icons ${(icons.packs.reduce((sum, pack) => sum + pack.length, 0) / 1e6).toFixed(2)} MB, ${deltas} of ${parts.length} parts build on older ones`,
    );
  }
}

const parameters = process.argv.slice(2);
const exactStore = parameters.find((value) => value.startsWith('--stills='))?.slice(9);
const [output, ...lines] = parameters.filter((value) => !value.startsWith('--'));
if (!output || !lines.length) throw new Error('Usage: build.ts <output> <version,version,...> ...');
await mkdir(join(output, 'work'), { recursive: true });
for (const line of lines) await buildLine('public', output, line.split(','), exactStore);
