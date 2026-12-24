/**
 * The icons of a line: every different picture once, on sheets of similar icons.
 * A version adds sheets with its new pictures and never changes older ones.
 */
import { mkdir, open, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { SHEET_PIXELS, sheetPath, type StoreSheet } from '../../src/lib/dataset/store/storeFormat';
import { compareGoodsIds, iconCells, type PackDataset, type Shard } from './packDataset';
import { readIconSheet, readSheetHashes, type IconPixels } from './sheets';
import { inParallel, sha256 } from './storeFiles';

const SHEETS_AT_ONCE = 12;

interface IconOwner {
  id: string;
  /** The item that a service icon shows. */
  goodsId?: string;
  name: string;
  icon: { sheetId: string; index: number } | null;
}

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

async function readOwners(dataset: PackDataset): Promise<IconOwner[]> {
  const owners: IconOwner[] = await dataset.goods();
  for (const asset of dataset.manifest.catalogAssets) {
    if (asset.role !== 'specialMetadata') continue;
    const shard: Shard = await dataset.shard(asset);
    for (const { id, goodsId, icon } of (shard.specialServiceIcons ?? []) as IconOwner[])
      owners.push({ id, goodsId, name: '', icon });
  }
  return owners;
}

/** The icons that a line has so far. */
export class LineIcons {
  /** Icon numbers by the hash of their pixels. */
  readonly numbers = new Map<string, number>();

  constructor(
    readonly size: number,
    private readonly store: string,
    readonly sheets: StoreSheet[] = [],
  ) {}

  get count(): number {
    return this.sheets.reduce((end, { first, count }) => Math.max(end, first + count), 0);
  }

  get columns(): number {
    return SHEET_PIXELS / this.size;
  }

  /** The pixels of these icons. */
  async read(
    wanted: { has(icon: number): boolean },
    use: (icon: number, pixels: IconPixels) => void,
  ): Promise<void> {
    await inParallel(this.sheets, SHEETS_AT_ONCE, async (sheet) => {
      const numbers = Array.from({ length: sheet.count }, (_, index) => sheet.first + index);
      const used = numbers.filter((icon) => wanted.has(icon));
      if (!used.length) return;
      const icons = await readIconSheet(join(this.store, sheetPath(sheet)), this.columns);
      for (const icon of used) use(icon, icons[icon - sheet.first]!);
    });
  }

  /** The hash of every icon's pixels, by its number. */
  async hashes(): Promise<Map<number, string>> {
    const sheets = await inParallel(this.sheets, SHEETS_AT_ONCE, async (sheet) => {
      const hashes = await readSheetHashes(join(this.store, sheetPath(sheet)), this.columns);
      return hashes
        .slice(0, sheet.count)
        .map((hash, index): [number, string] => [sheet.first + index, hash]);
    });
    return new Map(sheets.flat());
  }

  /** Reads the pictures of the line's earlier versions. */
  static async open(size: number, store: string, sheets: StoreSheet[]): Promise<LineIcons> {
    const icons = new LineIcons(size, store, sheets);
    for (const [icon, hash] of await icons.hashes()) icons.numbers.set(hash, icon);
    return icons;
  }

  private async write(first: number, icons: readonly IconPixels[]): Promise<StoreSheet> {
    const { size, columns } = this;
    const pixels = new Uint32Array(SHEET_PIXELS ** 2);
    icons.forEach((icon, index) => {
      const start = Math.floor(index / columns) * size * SHEET_PIXELS + (index % columns) * size;
      for (let row = 0; row < size; row++)
        pixels.set(icon.subarray(row * size, (row + 1) * size), start + row * SHEET_PIXELS);
    });
    const bytes = await sharp(new Uint8Array(pixels.buffer), {
      raw: { width: SHEET_PIXELS, height: SHEET_PIXELS, channels: 4 },
    })
      .webp({ lossless: true, effort: 6 })
      .toBuffer();
    const sheet = { first, count: icons.length, bytes: bytes.length, sha256: sha256(bytes) };
    await writeFile(join(this.store, sheetPath(sheet)), bytes);
    return sheet;
  }

  /**
   * Adds the new pictures of a dataset and returns the number of each of its
   * icons. `stills` has the moving items that show an icon the line already has.
   */
  async add(
    dataset: PackDataset,
    stills: ReadonlyMap<string, number>,
    threads: number,
  ): Promise<(place: { sheetId: string; index: number }, goodsId?: string) => number> {
    const { size, columns } = this;
    if (dataset.iconSize !== size) throw new Error('Icon sizes differ in one line');
    const cellOf = iconCells(dataset);
    const shown = (place: { sheetId: string; index: number }, goodsId?: string) =>
      (goodsId === undefined ? undefined : stills.get(goodsId)) ?? cellOf(place);
    const firstPlace = new Map<string, number>();
    orderOwners(await readOwners(dataset)).forEach(({ id, goodsId = id, icon }, place) => {
      const cell = icon && shown(icon, goodsId);
      if (typeof cell === 'string' && !firstPlace.has(cell)) firstPlace.set(cell, place);
    });
    // New pictures wait in a file, because all of them together need too much memory.
    const added = new Map<string, { place: number; position: number }>();
    const cellHashes = new Map<string, string>();
    const file = join(this.store, `${dataset.manifest.datasetId}.pixels`);
    await mkdir(join(this.store, 'icons'), { recursive: true });
    const raw = await open(file, 'w+');
    try {
      const hashes = await dataset.pictureHashes([...firstPlace.keys()].map((c) => c.slice(0, 64)));
      const cells: string[] = [];
      for (const [cell, place] of firstPlace) {
        const pixels = hashes.get(cell.slice(0, 64))![Number(cell.slice(65))]!;
        cellHashes.set(cell, pixels);
        if (this.numbers.has(pixels)) continue;
        const known = added.get(pixels);
        if (known) known.place = Math.min(known.place, place);
        else {
          added.set(pixels, { place, position: -1 });
          cells.push(cell);
        }
      }
      let written = 0;
      for await (const [cell, { buffer, byteOffset, byteLength }] of dataset.pictures(cells)) {
        added.get(cellHashes.get(cell)!)!.position = written++;
        await raw.write(new Uint8Array(buffer, byteOffset, byteLength));
      }
      const ordered = [...added].sort(([, left], [, right]) => left.place - right.place);
      const first = this.count;
      ordered.forEach(([pixels], index) => this.numbers.set(pixels, first + index));
      const perSheet = columns ** 2;
      const starts = Array.from(
        { length: Math.ceil(ordered.length / perSheet) },
        (_, index) => index * perSheet,
      );
      const sheetsAdded = await inParallel(starts, threads, async (start) => {
        const icons = await Promise.all(
          ordered.slice(start, start + perSheet).map(async ([, { position }]) => {
            const icon = new Uint32Array(size * size);
            const bytes = new Uint8Array(icon.buffer);
            await raw.read(bytes, 0, bytes.length, position * bytes.length);
            return icon;
          }),
        );
        return this.write(first + start, icons);
      });
      this.sheets.push(...sheetsAdded);
    } finally {
      await raw.close();
      await rm(file);
    }
    return (place, goodsId) => {
      const cell = shown(place, goodsId);
      const icon = typeof cell === 'number' ? cell : this.numbers.get(cellHashes.get(cell)!);
      if (icon === undefined) throw new Error('An icon is not in the store');
      return icon;
    };
  }
}
