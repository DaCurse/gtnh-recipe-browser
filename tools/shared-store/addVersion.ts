/** Adds one version to a shared store. Files of the versions before it stay as they are. */
import { mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { constants, zstdCompress } from 'node:zlib';
import { dropCalculatedIds } from '../../src/lib/dataset/store/calculatedIds';
import { encodeColumns, type GoodsTable } from '../../src/lib/dataset/store/columns';
import { groupSimilarRecords } from '../../src/lib/dataset/store/recordOrder';
import {
  MOVING_PART,
  STORE_VERSION,
  type MovingItem,
  type StartPart,
  type StoreFile,
  type StorePart,
  type StoreVersion,
} from '../../src/lib/dataset/store/storeFormat';
import { LineIcons } from './icons';
import { partValues, storedManifest } from './partValues';
import { compareGoodsIds, iconCells, type PackDataset } from './packDataset';
import { chooseCaptures, isMoving, looksSame, pictureDistance } from './stills';
import type { IconPixels } from './sheets';
import {
  inParallel,
  lineOf,
  openStore,
  placeFile,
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

export function zstd(bytes: Uint8Array, prefix?: Uint8Array): Promise<Buffer> {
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
async function newGoods(dataset: PackDataset, known: ReadonlySet<string>): Promise<string[]> {
  const goods = await dataset.goods();
  const groups = await dataset.shards(dataset.manifest.ingredientGroupShards);
  const ids = [...goods, ...groups.flatMap((shard) => shard.ingredientGroups as typeof goods)];
  return [...new Set(ids.map(({ id }) => id))].filter((id) => !known.has(id)).sort(compareGoodsIds);
}

type LineReader = ReturnType<typeof openStore>;

/** The icons that items had in the versions of a line, oldest first. */
async function iconHistory(line: readonly LineReader[]): Promise<Map<string, number[]>> {
  const history = new Map<string, number[]>();
  for (const { reader } of line)
    for (const { id, icon } of ((await reader.part('start')) as StartPart).goods)
      if (typeof icon === 'number') {
        const seen = history.get(id);
        if (seen) seen.push(icon);
        else history.set(id, [icon]);
      }
  return history;
}

/** The items on each sheet of a pack that an earlier version has too. */
async function knownOwners(dataset: PackDataset, history: ReadonlyMap<string, number[]>) {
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
  return owners;
}

type Owners = Awaited<ReturnType<typeof knownOwners>>;

/**
 * Lets an icon that looks the same as an earlier one of its item count as that one. Of
 * several, it takes the one on the sheet that has the most icons for this version, so
 * that the version needs few sheets.
 */
async function matchLookalikes(
  dataset: PackDataset,
  owners: Owners,
  history: ReadonlyMap<string, number[]>,
  icons: LineIcons,
): Promise<void> {
  /** A cell with each new picture that is compared. */
  const cells = new Map<string, string>();
  /** The new pictures to compare each older icon with. */
  const candidates = new Map<number, Set<string>>();
  const matches = new Map<string, Set<number>>();
  for (const [sheet, hashes] of await dataset.pictureHashes(owners.keys())) {
    for (const { id, index } of owners.get(sheet)!) {
      const hash = hashes[index]!;
      const exact = icons.numbers.get(hash);
      const found = matches.get(hash) ?? new Set<number>();
      matches.set(hash, exact === undefined ? found : found.add(exact));
      for (const icon of new Set(history.get(id)!)) {
        if (icon === exact) continue;
        cells.set(hash, `${sheet}:${index}`);
        const compared = candidates.get(icon) ?? new Set<string>();
        candidates.set(icon, compared.add(hash));
      }
    }
  }
  const pictures = new Map<string, IconPixels>();
  for await (const [cell, pixels] of dataset.pictures(cells.values()))
    pictures.set(cell, pixels.slice());
  await icons.read(candidates, (icon, pixels) => {
    for (const hash of candidates.get(icon)!)
      if (looksSame(pictures.get(cells.get(hash)!)!, pixels)) matches.get(hash)!.add(icon);
  });
  const sheetOf = new Map<number, number>();
  for (const { first, count } of icons.sheets)
    for (let icon = first; icon < first + count; icon++) sheetOf.set(icon, first);
  const uses = new Map<number, number>();
  for (const found of matches.values())
    for (const icon of found) {
      const sheet = sheetOf.get(icon)!;
      uses.set(sheet, (uses.get(sheet) ?? 0) + 1);
    }
  const usesOf = (icon: number) => uses.get(sheetOf.get(icon)!)!;
  for (const [hash, found] of matches) {
    const [best] = [...found].sort((a, b) => usesOf(b) - usesOf(a) || a - b);
    if (best !== undefined) icons.numbers.set(hash, best);
  }
}

/** What moving items show in a version that continues a line. */
async function continueStills(
  dataset: PackDataset,
  line: readonly LineReader[],
  icons: LineIcons,
): Promise<{ moving: MovingItem[]; stills: Map<string, number> }> {
  const { moving } = (await line.at(-1)!.reader.part(MOVING_PART)) as { moving: MovingItem[] };
  const limits = new Map(moving.map(({ id, limit }) => [id, limit]));
  const history = await iconHistory(line);
  const owners = await knownOwners(dataset, history);
  await matchLookalikes(dataset, owners, history, icons);
  const captured = new Map<string, string>();
  for (const [sheet, hashes] of await dataset.pictureHashes(owners.keys())) {
    for (const { id, index } of owners.get(sheet)!) {
      const known = icons.numbers.get(hashes[index]!);
      const seen = history.get(id)!;
      if (known !== undefined && seen.includes(known)) continue;
      if (limits.has(id) || isMoving([...seen, -1])) captured.set(id, `${sheet}:${index}`);
    }
  }
  const captures = new Map<string, IconPixels>();
  for await (const [cell, pixels] of dataset.pictures(new Set(captured.values())))
    captures.set(cell, pixels.slice());
  const needed = new Set([...captured.keys()].flatMap((id) => history.get(id)!));
  const pictures = new Map<number, IconPixels>();
  await icons.read(needed, (icon, pixels) => pictures.set(icon, pixels.slice()));

  const stills = new Map<string, number>();
  for (const [id, cell] of captured) {
    const picture = captures.get(cell)!;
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

export async function addVersion(dataset: PackDataset, store: string): Promise<StoredVersion> {
  const { gtnhVersion, datasetId } = dataset.manifest;
  await mkdir(join(store, 'icons'), { recursive: true });
  const stored = await storedVersions(store);
  const present = stored.find(({ version }) => version.manifest.datasetId === datasetId);
  if (present) return present;
  const versions = lineOf(stored, dataset.iconSize);
  const line = versions.map((version) => openStore(store, version));
  const head = line.at(-1)?.reader;
  const previous = head?.version.line ?? [];
  // A dataset that was removed and comes back needs a name of its own.
  let lineName = datasetId;
  for (let time = 2; previous.includes(lineName); time++) lineName = `${datasetId}~${time}`;
  try {
    const sheets = new Map(versions.flatMap((version) => version.sheets.map((s) => [s.first, s])));
    const icons = await LineIcons.open(
      dataset.iconSize,
      store,
      [...sheets.values()].sort((left, right) => left.first - right.first),
    );
    let moving: MovingItem[] = [];
    let stills = new Map<string, number>();
    if (head) ({ moving, stills } = await continueStills(dataset, line, icons));
    const iconNumber = await icons.add(dataset, stills, 6);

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
    keep(`ids:${lineName}`, idColumns.length, await zstd(idColumns));

    const usedIcons = new Set<number>();
    const values = partValues(dataset, {
      goods,
      order: await dataset.order(),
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
    await placeFile(join(store, dataFile), data, dataset.workFolder);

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
    for (const id of previous)
      await listChain(head!.version, head!.chain(`ids:${id}`), `ids:${id}`);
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
      manifest: await storedManifest(dataset),
      line: [...previous, lineName],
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
    await placeFile(join(store, name), description, dataset.workFolder);
    await pruneStore(store);
    return { name, version };
  } finally {
    for (const { close } of line) await close();
    await rm(dataset.workFolder, { recursive: true, force: true });
  }
}
