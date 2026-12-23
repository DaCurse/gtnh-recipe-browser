/**
 * The icons of a line: every different picture once, on sheets of similar icons.
 * A version adds sheets with its new pictures and never changes older ones.
 */
import { mkdir, open, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { SHEET_PIXELS, sheetPath, type StoreSheet } from '../../src/lib/dataset/store/storeFormat';
import {
  compareGoodsIds,
  iconCells,
  readIconSheet,
  type IconPixels,
  type PublishedDataset,
  type Shard,
} from './published';
import { pixelHash } from './stills';
import { inParallel, sha256 } from './storeFiles';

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

async function readOwners(dataset: PublishedDataset): Promise<IconOwner[]> {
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

  async read(use: (icon: number, pixels: IconPixels) => void): Promise<void> {
    await inParallel(this.sheets, 4, async (sheet) => {
      const icons = await readIconSheet(join(this.store, sheetPath(sheet)), this.columns);
      for (let index = 0; index < sheet.count; index++) use(sheet.first + index, icons[index]!);
    });
  }

  /** Reads the pictures of the line's earlier versions. */
  static async open(size: number, store: string, sheets: StoreSheet[]): Promise<LineIcons> {
    const icons = new LineIcons(size, store, sheets);
    await icons.read((icon, pixels) => icons.numbers.set(pixelHash(pixels), icon));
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
   * icons. `stills` has the moving items that show another `sheet:cell`, or an
   * icon that the line already has.
   */
  async add(
    dataset: PublishedDataset,
    datasets: readonly PublishedDataset[],
    stills: ReadonlyMap<string, string | number>,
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
    const cellsBySheet = new Map<string, number[]>();
    for (const cell of firstPlace.keys()) {
      const hash = cell.slice(0, 64);
      const cells = cellsBySheet.get(hash);
      if (cells) cells.push(Number(cell.slice(65)));
      else cellsBySheet.set(hash, [Number(cell.slice(65))]);
    }

    // New pictures wait in a file, because all of them together need too much memory.
    const added = new Map<string, { place: number; position: number }>();
    const cellHashes = new Map<string, string>();
    const file = join(this.store, `${dataset.manifest.datasetId}.pixels`);
    await mkdir(join(this.store, 'icons'), { recursive: true });
    const raw = await open(file, 'w+');
    try {
      const sheets = new Map(
        datasets.flatMap((source) =>
          source.manifest.iconSheets.map((sheet) => [sheet.sha256, { source, sheet }] as const),
        ),
      );
      for (const [hash, cells] of cellsBySheet) {
        const { source, sheet } = sheets.get(hash)!;
        const icons = await source.sheet(sheet);
        for (const index of cells) {
          const cell = `${hash}:${index}`;
          const pixels = pixelHash(icons[index]!);
          cellHashes.set(cell, pixels);
          if (this.numbers.has(pixels)) continue;
          const place = firstPlace.get(cell)!;
          const known = added.get(pixels);
          if (known) known.place = Math.min(known.place, place);
          else {
            added.set(pixels, { place, position: added.size });
            await raw.write(new Uint8Array(icons[index]!.buffer));
          }
        }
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
