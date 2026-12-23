/** Adds one version to a shared store. Files of the versions before it stay as they are. */
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { constants, zstdCompress } from 'node:zlib';
import { dropCalculatedIds } from '../../src/lib/dataset/store/calculatedIds';
import { encodeColumns, type GoodsTable } from '../../src/lib/dataset/store/columns';
import { groupSimilarRecords } from '../../src/lib/dataset/store/recordOrder';
import {
  MOVING_PART,
  STORE_VERSION,
  type CatalogOrder,
  type MovingItem,
  type StartPart,
  type StoreFile,
  type StorePart,
  type StoreVersion,
} from '../../src/lib/dataset/store/storeFormat';
import { LineIcons } from './icons';
import { partValues, storedManifest } from './partValues';
import { compareGoodsIds, iconCells, type IconPixels, type PublishedDataset } from './published';
import { chooseCaptures, isMoving, pictureDistance, pixelHash, type LineStills } from './stills';
import {
  inParallel,
  lineOf,
  openStore,
  pruneStore,
  sha256,
  storedVersions,
  type StoredVersion,
} from './storeFiles';

const compress = promisify(zstdCompress);
/** A part is compressed against an older one only if that makes it this much smaller. */
const LARGEST_DELTA = 0.6;
/** How many older parts a reader needs at most for one part. */
const MAX_PREFIXES = 2;
/** Visitors need these first, and one read is faster than two. */
const COMPLETE_PARTS = ['order', 'start'];
const NO_GOODS = { ids: [], numbers: new Map<string, number>() };

function zstd(bytes: Uint8Array, prefix?: Uint8Array): Promise<Buffer> {
  return compress(bytes, {
    params: {
      [constants.ZSTD_c_compressionLevel]: 19,
      [constants.ZSTD_c_windowLog]: 26,
      ...(prefix ? { [constants.ZSTD_c_enableLongDistanceMatching]: 1 } : {}),
    },
    pledgedSrcSize: bytes.length,
    ...(prefix ? { dictionary: prefix } : {}),
  } as Parameters<typeof compress>[1]);
}

/** Goods and groups that the line doesn't have yet, in the order of their new numbers. */
async function newGoods(dataset: PublishedDataset, known: ReadonlySet<string>): Promise<string[]> {
  const goods = await dataset.goods();
  const groups = await dataset.shards(dataset.manifest.ingredientGroupShards);
  const ids = [...goods, ...groups.flatMap((shard) => shard.ingredientGroups as typeof goods)];
  return [...new Set(ids.map(({ id }) => id))].filter((id) => !known.has(id)).sort(compareGoodsIds);
}

type LineReader = ReturnType<typeof openStore>;

/** What moving items show in a version that continues a line. */
async function continueStills(
  dataset: PublishedDataset,
  line: readonly LineReader[],
  icons: LineIcons,
): Promise<{ moving: MovingItem[]; stills: Map<string, number> }> {
  const { moving } = (await line.at(-1)!.reader.part(MOVING_PART)) as { moving: MovingItem[] };
  const limits = new Map(moving.map(({ id, limit }) => [id, limit]));
  const history = new Map<string, number[]>();
  for (const { reader } of line)
    for (const { id, icon } of ((await reader.part('start')) as StartPart).goods)
      if (typeof icon === 'number') {
        const seen = history.get(id);
        if (seen) seen.push(icon);
        else history.set(id, [icon]);
      }

  const cellOf = iconCells(dataset);
  const owners = new Map<string, Array<{ id: string; index: number }>>();
  for (const { id, icon } of await dataset.goods()) {
    if (!icon || !history.has(id)) continue;
    const [sheet, index] = cellOf(icon).split(':') as [string, string];
    const entry = { id, index: Number(index) };
    const cells = owners.get(sheet);
    if (cells) cells.push(entry);
    else owners.set(sheet, [entry]);
  }
  const captured = new Map<string, IconPixels>();
  for (const sheet of dataset.manifest.iconSheets) {
    const cells = owners.get(sheet.sha256);
    if (!cells) continue;
    const pixels = await dataset.sheet(sheet);
    for (const { id, index } of cells) {
      const known = icons.numbers.get(pixelHash(pixels[index]!));
      const seen = history.get(id)!;
      if (known !== undefined && seen.includes(known)) continue;
      if (limits.has(id) || isMoving([...seen, -1])) captured.set(id, pixels[index]!);
    }
  }
  const needed = new Set([...captured.keys()].flatMap((id) => history.get(id)!));
  const pictures = new Map<number, IconPixels>();
  await icons.read((icon, pixels) => needed.has(icon) && pictures.set(icon, pixels));

  const stills = new Map<string, number>();
  for (const [id, picture] of captured) {
    const seen = history.get(id)!;
    const limit = limits.get(id);
    if (limit === undefined) {
      const { chosen, limit: found } = chooseCaptures([
        ...seen.map((icon) => pictures.get(icon)!),
        picture,
      ]);
      moving.push({ id, limit: Math.ceil(found) });
      const still = seen[chosen.at(-1)!];
      if (still !== undefined) stills.set(id, still);
      continue;
    }
    const nearest = [...new Set(seen)]
      .map((icon) => ({ icon, distance: pictureDistance(picture, pictures.get(icon)!) }))
      .sort((left, right) => left.distance - right.distance)[0]!;
    if (nearest.distance <= limit) stills.set(id, nearest.icon);
  }
  return { moving, stills };
}

/** The older parts that are worth trying as the prefix of a new one. */
function prefixCandidates(line: readonly LineReader[], key: string) {
  let candidates: Array<{ line: LineReader; chain: StorePart[] }> = [];
  for (const entry of line) {
    if (!entry.reader.has(key)) continue;
    const chain = entry.reader.chain(key);
    // A complete part and the newest one are enough.
    candidates = chain.length > 1 ? candidates.filter((older) => older.chain.length === 1) : [];
    candidates.push({ line: entry, chain });
  }
  return candidates.filter(({ chain }) => chain.length <= MAX_PREFIXES);
}

interface AddOptions {
  store: string;
  order?: CatalogOrder;
  /** For the versions that start a line together: their shared pictures. */
  founding?: { datasets: readonly PublishedDataset[]; stills: LineStills };
}

/** A version that others build on can only be replaced together with them. */
async function dropReplaced(store: string, gtnhVersion: string): Promise<StoredVersion[]> {
  const stored = await storedVersions(store);
  const replaced = stored.filter(({ version }) => version.manifest.gtnhVersion === gtnhVersion);
  if (!replaced.length) return stored;
  const dependent = stored.find(
    ({ version }) =>
      version.manifest.gtnhVersion !== gtnhVersion && version.line.includes(gtnhVersion),
  );
  if (dependent)
    throw new Error(
      `${dependent.version.manifest.gtnhVersion} builds on ${gtnhVersion}. Build the whole line again.`,
    );
  for (const { name } of replaced) await rm(join(store, name));
  return stored.filter((entry) => !replaced.includes(entry));
}

export async function addVersion(
  dataset: PublishedDataset,
  { store, order, founding }: AddOptions,
): Promise<StoredVersion> {
  const { gtnhVersion, datasetId } = dataset.manifest;
  await mkdir(join(store, 'icons'), { recursive: true });
  const versions = lineOf(await dropReplaced(store, gtnhVersion), dataset.iconSize);
  const line = versions.map((version) => openStore(store, version));
  const head = line.at(-1)?.reader;
  try {
    const sheets = new Map(versions.flatMap((version) => version.sheets.map((s) => [s.first, s])));
    const icons = await LineIcons.open(
      dataset.iconSize,
      store,
      [...sheets.values()].sort((left, right) => left.first - right.first),
    );
    let moving: MovingItem[] = [];
    let stills = new Map<string, string | number>();
    if (founding) {
      moving = founding.stills.moving;
      stills = founding.stills.cells[founding.datasets.indexOf(dataset)]!;
    } else if (head) ({ moving, stills } = await continueStills(dataset, line, icons));
    const iconNumber = await icons.add(dataset, founding?.datasets ?? [dataset], stills, 6);

    const known = head ? await head.goods() : [];
    const added = await newGoods(dataset, new Set(known));
    const ids = [...known, ...added];
    const goods: GoodsTable = { ids, numbers: new Map(ids.map((id, index) => [id, index])) };

    const chunks: Uint8Array[] = [];
    let length = 0;
    const own: Array<{ part: Omit<StorePart, 'file' | 'prefix'>; prefix?: StorePart[] }> = [];
    const prefixOwner = new Map<StorePart, StoreVersion>();
    const keep = (key: string, size: number, bytes: Uint8Array, prefix?: StorePart[]) => {
      own.push({
        part: { key, offset: length, length: bytes.length, size, sha256: sha256(bytes) },
        ...(prefix ? { prefix } : {}),
      });
      chunks.push(bytes);
      length += bytes.length;
    };
    const idColumns = encodeColumns(added, NO_GOODS);
    keep(`ids:${gtnhVersion}`, idColumns.length, await zstd(idColumns));

    const usedIcons = new Set<number>();
    const values = partValues(dataset, {
      goods,
      order,
      iconNumber: (place, goodsId) => {
        const icon = iconNumber(place, goodsId);
        usedIcons.add(icon);
        return icon;
      },
    });
    const encoded: Array<{ key: string; raw: Uint8Array }> = [];
    for await (const [key, value] of values)
      encoded.push({
        key,
        raw: encodeColumns([dropCalculatedIds(groupSimilarRecords(value, goods.numbers))], goods),
      });
    encoded.push({ key: MOVING_PART, raw: encodeColumns([{ moving }], goods) });

    const compressed = await inParallel(encoded, 4, async ({ key, raw }) => {
      const alone = await zstd(raw);
      let best: { bytes: Uint8Array; prefix?: StorePart[]; owner?: StoreVersion } = {
        bytes: alone,
      };
      if (!COMPLETE_PARTS.includes(key))
        for (const { line: older, chain } of prefixCandidates(line, key)) {
          const bytes = await zstd(raw, await older.reader.columns(key));
          if (bytes.length < best.bytes.length && bytes.length < alone.length * LARGEST_DELTA)
            best = { bytes, prefix: chain, owner: older.reader.version };
        }
      return { key, size: raw.length, ...best };
    });
    for (const { key, size, bytes, prefix, owner } of compressed) {
      if (owner) prefixOwner.set(prefix!.at(-1)!, owner);
      keep(key, size, bytes, prefix);
    }

    const data = Buffer.concat(chunks);
    const dataFile = `${gtnhVersion}-${sha256(data).slice(0, 12)}.data`;
    await writeFile(join(store, dataFile), data);

    const files: StoreFile[] = [];
    const parts: StorePart[] = [];
    const fileNumber = async (name: string) => {
      const index = files.findIndex((file) => file.name === name);
      if (index >= 0) return index;
      return files.push({ name, bytes: (await stat(join(store, name))).size }) - 1;
    };
    const listed = new Map<string, number>();
    /** Lists a part of an older version and what it builds on. */
    const listChain = async (owner: StoreVersion, chain: readonly StorePart[], key: string) => {
      let prefix: number | undefined;
      for (const [position, part] of chain.entries()) {
        const name = owner.files[part.file]!.name;
        const place = `${name}:${part.offset}`;
        let index = listed.get(place);
        if (index === undefined) {
          index = parts.length;
          listed.set(place, index);
          const { offset, length: bytes, size, sha256: hash } = part;
          parts.push({
            key: position === chain.length - 1 ? key : '',
            file: await fileNumber(name),
            offset,
            length: bytes,
            size,
            sha256: hash,
            ...(prefix === undefined ? {} : { prefix }),
          });
        }
        prefix = index;
      }
      return prefix;
    };
    for (const { reader } of line) {
      const key = `ids:${reader.version.manifest.gtnhVersion}`;
      await listChain(reader.version, reader.chain(key), key);
    }
    for (const { part, prefix } of own) {
      const older = prefix && (await listChain(prefixOwner.get(prefix.at(-1)!)!, prefix, ''));
      const { key, ...place } = part;
      parts.push({
        key,
        file: await fileNumber(dataFile),
        ...place,
        ...(older === undefined ? {} : { prefix: older }),
      });
    }

    const version: StoreVersion = {
      storeVersion: STORE_VERSION,
      manifest: storedManifest(dataset),
      line: [...versions.map((older) => older.manifest.gtnhVersion), gtnhVersion],
      files,
      parts,
      iconSize: icons.size,
      sheets: icons.sheets.filter(({ first, count }) => {
        for (let icon = first; icon < first + count; icon++) if (usedIcons.has(icon)) return true;
        return false;
      }),
    };
    const description = JSON.stringify(version);
    const name = `${datasetId}.${sha256(Buffer.from(description)).slice(0, 12)}.json`;
    await writeFile(join(store, name), description);
    await pruneStore(store);
    return { name, version };
  } finally {
    for (const { close } of line) await close();
  }
}
