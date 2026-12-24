/** Reads a dataset as the pack builder writes it, which the shared store is made from. */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { decode } from '@msgpack/msgpack';
import sharp from 'sharp';
import type { GeneratedPackManifest, ImmutableAsset } from '../pack-builder/manifest';
import { readLogicalAsset } from '../pack-builder/recordPages';
import { SHEET_PIXELS, type CatalogOrder } from '../../src/lib/dataset/store/storeFormat';

/** Pixels in memory order (RGBA), with transparent ones as 0. */
export type IconPixels = Uint32Array<ArrayBuffer>;

export interface IconPlace {
  sheetId: string;
  index: number;
}

export type Shard = Record<string, unknown>;

export class PackDataset {
  private readonly assets: string;

  private constructor(
    readonly manifest: GeneratedPackManifest,
    private readonly directory: string,
  ) {
    this.assets = join(directory, 'assets', 'sha256');
  }

  static async open(directory: string): Promise<PackDataset> {
    const manifest = JSON.parse(
      await readFile(join(directory, 'pack-manifest.json'), 'utf8'),
    ) as GeneratedPackManifest;
    return new PackDataset(manifest, directory);
  }

  /** What decides the order of the item list. */
  async order(): Promise<CatalogOrder> {
    const { sourceDataSha256, registryIds, subtypes } = JSON.parse(
      await readFile(join(this.directory, 'catalog-order.json'), 'utf8'),
    ) as {
      sourceDataSha256: string;
      registryIds: Record<string, number>;
      subtypes?: string[];
    };
    if (sourceDataSha256 !== this.manifest.source.dataSha256)
      throw new Error(`The item order of ${this.manifest.datasetId} is from another export`);
    return { registryIds: Object.entries(registryIds), ...(subtypes && { subtypes }) };
  }

  /** The multiblock parts, if the pack has them. */
  async multiblocks(): Promise<Array<[key: string, value: unknown]>> {
    const { multiblocksSha256 } = this.manifest.source;
    if (!multiblocksSha256) return [];
    const bytes = await readFile(join(this.directory, 'multiblocks.mpk'));
    if (createHash('sha256').update(bytes).digest('hex') !== multiblocksSha256)
      throw new Error(`The multiblocks of ${this.manifest.datasetId} are from another export`);
    return decode(bytes) as Array<[string, unknown]>;
  }

  /** The exact bytes of a logical shard, checked against the manifest. */
  bytes(asset: ImmutableAsset): Promise<Uint8Array> {
    return readLogicalAsset(asset, this.manifest, this.assets);
  }

  async shard(asset: ImmutableAsset): Promise<Shard> {
    return decode(await this.bytes(asset)) as Shard;
  }

  async shards(assets: readonly ImmutableAsset[]): Promise<Shard[]> {
    const result: Shard[] = [];
    for (const asset of assets) result.push(await this.shard(asset));
    return result;
  }

  async goods(): Promise<Array<{ id: string; name: string; icon: IconPlace | null }>> {
    const shards = await this.shards(
      this.manifest.catalogAssets.filter(({ role }) => role === 'goods'),
    );
    return shards.flatMap(({ goods }) => goods as Array<{ id: string; name: string; icon: null }>);
  }

  /** All cells of an icon sheet. */
  async sheet({ url, columns }: { url: string; columns: number }): Promise<IconPixels[]> {
    return readIconSheet(join(this.assets, basename(url)), columns);
  }

  get iconSize(): number {
    const columns = new Set(this.manifest.iconSheets.map((sheet) => sheet.columns));
    if (columns.size !== 1) throw new Error('Icon sizes differ in one dataset');
    return SHEET_PIXELS / [...columns][0]!;
  }
}

/** All cells of a square sheet. */
export async function readIconSheet(file: string, columns: number): Promise<IconPixels[]> {
  // Given a path, sharp keeps the file open, and Windows then can't delete it.
  const { data, info } = await sharp(await readFile(file))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.width !== SHEET_PIXELS || info.height !== SHEET_PIXELS)
    throw new Error(`${basename(file)} has an unexpected size`);
  const size = info.width / columns;
  const pixels = new Uint32Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length));
  return Array.from({ length: columns ** 2 }, (_, index) => {
    const icon = new Uint32Array(size * size);
    const start = Math.floor(index / columns) * size * info.width + (index % columns) * size;
    for (let row = 0; row < size; row++)
      icon.set(
        pixels.subarray(start + row * info.width, start + row * info.width + size),
        row * size,
      );
    for (let pixel = 0; pixel < icon.length; pixel++) if (!(icon[pixel]! >>> 24)) icon[pixel] = 0;
    return icon;
  });
}

/** `sheet:cell` with the full hash of the sheet, for an icon reference. */
export function iconCells({ manifest }: PackDataset) {
  const sheets = new Map(
    manifest.iconSheets.flatMap(({ id, sha256 }) => [
      [id, sha256],
      [sha256.slice(0, 16), sha256],
    ]),
  );
  return (icon: IconPlace) => {
    const sheet = sheets.get(icon.sheetId);
    if (!sheet) throw new Error(`Unknown icon sheet ${icon.sheetId}`);
    return `${sheet}:${icon.index}`;
  };
}

/** Order by the parts of an ID, with numbers by value, so related items are neighbors. */
export function compareGoodsIds(left: string, right: string): number {
  const a = left.split(':');
  const b = right.split(':');
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const x = a[index]!;
    const y = b[index]!;
    if (x === y) continue;
    if (/^\d{1,9}$/.test(x) && /^\d{1,9}$/.test(y) && Number(x) !== Number(y))
      return Number(x) - Number(y);
    return x < y ? -1 : 1;
  }
  return a.length - b.length;
}
