/**
 * The icon library: every different picture once, in packs of similar icons.
 * A version adds packs with its new pictures and never changes older ones.
 */
import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { open, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chooseIconReferences, encodeIconPack } from './iconCodec';
import { PublishedDataset, compareGoodsIds, type Shard } from './published';
import type { Still } from './stills';
import { ICONS_PER_PACK } from './storeFormat';

interface IconOwner {
  id: string;
  /** The item that a service icon shows. */
  goodsId?: string;
  name: string;
  icon: { sheetId: string; index: number } | null;
}

export interface IconLibrary {
  size: number;
  versions: VersionIcons[];
}

export interface VersionIcons {
  version: string;
  first: number;
  count: number;
  /** Icon numbers by `sheet:cell` of the published dataset. */
  numbers: Record<string, number>;
  /** Icon numbers of moving items that show the picture of another version. */
  stills: Record<string, number>;
  packs: Uint8Array[];
}

/** Raise when `IconLibrary` or the icon codec changes, so a kept library is not reused. */
const CACHE_LAYOUT = 2;

const FACADE = /^(?:Facade: |Cable Facade - )(.*?)(?: \(Hollow\))?$/;

/** Icons in the order of their items. A facade follows the block it copies. */
function orderOwners(owners: readonly IconOwner[]): IconOwner[] {
  const blocks = new Map<string, string>();
  for (const { id, name } of owners) {
    if (FACADE.test(name)) continue;
    const known = blocks.get(name);
    if (known === undefined || compareGoodsIds(id, known) < 0) blocks.set(name, id);
  }
  return owners
    .map((owner) => {
      const block = FACADE.exec(owner.name)?.[1];
      return { owner, key: block === undefined ? owner.id : (blocks.get(block) ?? `~${block}`) };
    })
    .sort(
      (left, right) =>
        compareGoodsIds(left.key, right.key) || compareGoodsIds(left.owner.id, right.owner.id),
    )
    .map(({ owner }) => owner);
}

function shortSheetIds(dataset: PublishedDataset): Map<string, string> {
  return new Map(
    dataset.manifest.iconSheets.flatMap(({ id, sha256 }) => [
      [id, sha256],
      [sha256.slice(0, 16), sha256],
    ]),
  );
}

/** `sheet:cell` with the full hash of the sheet, for a stored icon reference. */
export function iconCells(dataset: PublishedDataset) {
  const sheets = shortSheetIds(dataset);
  return (icon: { sheetId: string; index: number }) => {
    const sheet = sheets.get(icon.sheetId);
    if (!sheet) throw new Error(`Unknown icon sheet ${icon.sheetId}`);
    return `${sheet}:${icon.index}`;
  };
}

async function readOwners(dataset: PublishedDataset): Promise<IconOwner[]> {
  const owners: IconOwner[] = [];
  for (const asset of dataset.manifest.catalogAssets) {
    if (asset.role !== 'goods' && asset.role !== 'specialMetadata') continue;
    const shard: Shard = await dataset.shard(asset);
    if (asset.role === 'goods') owners.push(...(shard.goods as IconOwner[]));
    else
      for (const { id, goodsId, icon } of (shard.specialServiceIcons ?? []) as IconOwner[])
        owners.push({ id, goodsId, name: '', icon });
  }
  return owners;
}

async function encodeInParallel(file: string, size: number, order: Uint32Array, processes: number) {
  const count = order.length;
  const packs = Math.ceil(count / ICONS_PER_PACK);
  const results: Uint8Array[] = [];
  await Promise.all(
    Array.from({ length: Math.min(processes, packs) }, async (_, worker) => {
      const child = fork(import.meta.filename, [file, size, count, worker, processes].map(String), {
        serialization: 'advanced',
      });
      child.send(order);
      child.on('message', ([index, pack]: [number, Uint8Array]) => (results[index] = pack));
      const [code] = (await once(child, 'exit')) as [number];
      if (code) throw new Error(`Icon encoder ${worker} failed`);
    }),
  );
  if (results.length !== packs || !packs) return results;
  for (let index = 0; index < packs; index++)
    if (!results[index]) throw new Error(`Icon pack ${index} is missing`);
  return results;
}

/** Adds the new pictures of each version in turn. All versions must have the same icon size. */
async function buildIconLibrary(
  datasets: readonly PublishedDataset[],
  workDirectory: string,
  processes: number,
  stills: readonly Still[] = [],
): Promise<IconLibrary> {
  const known = new Map<string, number>();
  const cellNumbers = new Map<string, number>();
  const versions: VersionIcons[] = [];
  const itemCells = new Map<string, Map<string, string>>();
  for (const dataset of stills.length ? datasets : []) {
    const cellOf = iconCells(dataset);
    const cells = new Map<string, string>();
    for (const { id, goodsId, icon } of await readOwners(dataset))
      if (icon && !goodsId) cells.set(id, cellOf(icon));
    itemCells.set(dataset.manifest.gtnhVersion, cells);
  }
  const sheets = new Map(
    datasets.flatMap(({ manifest }) => manifest.iconSheets.map((sheet) => [sheet.sha256, sheet])),
  );
  let size = 0;
  for (const dataset of datasets) {
    const cellOf = iconCells(dataset);
    const owners = orderOwners(await readOwners(dataset));
    const firstPlace = new Map<string, number>();
    const stillCells = new Map(
      stills
        .filter(({ version }) => version === dataset.manifest.gtnhVersion)
        .map(({ goodsId, from }) => [goodsId, itemCells.get(from)!.get(goodsId)!]),
    );
    owners.forEach(({ id, goodsId = id, icon }, place) => {
      if (!icon) return;
      const cell = stillCells.get(goodsId) ?? cellOf(icon);
      if (!firstPlace.has(cell)) firstPlace.set(cell, place);
    });
    // Only the sheets with cells that no earlier version has are decoded.
    const added: Array<{ hash: string; place: number; position: number }> = [];
    const file = join(workDirectory, `icons-${dataset.manifest.gtnhVersion}.raw`);
    const raw = await open(file, 'w');
    const addedPlaces = new Map<string, number>();
    const hashes = new Map<string, string>();
    for (const sheet of sheets.values()) {
      const wanted = [...Array(sheet.columns ** 2).keys()].filter((index) => {
        const cell = `${sheet.sha256}:${index}`;
        return firstPlace.has(cell) && !cellNumbers.has(cell);
      });
      if (!wanted.length) continue;
      const icons = await dataset.sheet(sheet);
      size ||= Math.sqrt(icons[0]!.length);
      if (icons[0]!.length !== size * size) throw new Error('Icon sizes differ in one line');
      for (const index of wanted) {
        const cell = `${sheet.sha256}:${index}`;
        const icon = icons[index]!;
        const hash = createHash('sha256').update(new Uint8Array(icon.buffer)).digest('hex');
        hashes.set(cell, hash);
        if (known.has(hash)) continue;
        const place = firstPlace.get(cell)!;
        const other = addedPlaces.get(hash);
        if (other === undefined) {
          addedPlaces.set(hash, added.length);
          added.push({ hash, place, position: added.length });
          await raw.write(new Uint8Array(icon.buffer));
        } else added[other]!.place = Math.min(added[other]!.place, place);
      }
    }
    added.sort((left, right) => left.place - right.place);
    const first = known.size;
    for (const { hash } of added) known.set(hash, known.size);
    await raw.close();
    const count = added.length;
    const order = Uint32Array.from(added, ({ position }) => position);
    for (const [cell, hash] of hashes) cellNumbers.set(cell, known.get(hash)!);
    const packs = await encodeInParallel(file, size, order, processes);
    await rm(file);
    versions.push({
      version: dataset.manifest.gtnhVersion,
      first,
      count,
      numbers: Object.fromEntries(
        [...firstPlace.keys()].map((cell) => [cell, cellNumbers.get(cell)!]),
      ),
      stills: Object.fromEntries([...stillCells].map(([id, cell]) => [id, cellNumbers.get(cell)!])),
      packs,
    });
    const bytes = packs.reduce((sum, pack) => sum + pack.length, 0);
    console.log(
      `${dataset.manifest.gtnhVersion}: ${count} new icons, ${(bytes / 1e6).toFixed(2)} MB, ${(bytes / Math.max(1, count)).toFixed(0)} bytes each`,
    );
  }
  return { size, versions };
}

async function encodeShare(): Promise<void> {
  const [file, ...numbers] = process.argv.slice(2);
  const [size, count, worker, processes] = numbers.map(Number) as [number, number, number, number];
  const [order] = (await once(process, 'message')) as [Uint32Array];
  const raw = await open(file!, 'r');
  const iconBytes = size * size * 4;
  for (let index = worker; index * ICONS_PER_PACK < count; index += processes) {
    const start = index * ICONS_PER_PACK;
    const length = Math.min(ICONS_PER_PACK, count - start);
    const icons: Uint32Array[] = [];
    for (let icon = start; icon < start + length; icon++) {
      const bytes = new Uint8Array(iconBytes);
      await raw.read(bytes, 0, iconBytes, order[icon]! * iconBytes);
      icons.push(new Uint32Array(bytes.buffer));
    }
    const pack = encodeIconPack(icons, chooseIconReferences(icons), size);
    await new Promise((sent) => process.send!([index, pack], undefined, undefined, sent));
  }
  await raw.close();
  process.disconnect();
}

if (process.send && process.argv[1] === import.meta.filename) await encodeShare();

/** Keeps a finished library, because encoding is the slowest step. */
export async function cachedIconLibrary(
  datasets: readonly PublishedDataset[],
  workDirectory: string,
  processes: number,
  stills: readonly Still[] = [],
): Promise<IconLibrary> {
  const key = JSON.stringify([
    CACHE_LAYOUT,
    datasets.map(({ manifest }) => manifest.datasetId),
    stills,
  ]);
  const index = join(workDirectory, `icons-${datasets[0]!.manifest.gtnhVersion}.json`);
  const data = join(workDirectory, `icons-${datasets[0]!.manifest.gtnhVersion}.packs`);
  try {
    const cached = JSON.parse(await readFile(index, 'utf8'));
    if (cached.key === key) {
      const bytes = new Uint8Array(await readFile(data));
      let offset = 0;
      for (const version of cached.versions)
        version.packs = version.packs.map((length: number) =>
          bytes.subarray(offset, (offset += length)),
        );
      return cached;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const library = await buildIconLibrary(datasets, workDirectory, processes, stills);
  await writeFile(data, Buffer.concat(library.versions.flatMap(({ packs }) => packs)));
  await writeFile(
    index,
    JSON.stringify({
      key,
      size: library.size,
      versions: library.versions.map((version) => ({
        ...version,
        packs: version.packs.map(({ length }) => length),
      })),
    }),
  );
  return library;
}
