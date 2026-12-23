/** Reads the format-7 datasets in `public/`, which are the source of this experiment. */
import { readFile, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { decode } from '@msgpack/msgpack';
import sharp from 'sharp';
import type { GeneratedPackManifest, ImmutableAsset } from '../pack-builder/manifest';
import { readLogicalAsset } from '../pack-builder/recordPages';
import type { IconPixels } from './iconCodec';

export type Shard = Record<string, unknown>;

export class PublishedDataset {
  private constructor(
    readonly manifest: GeneratedPackManifest,
    private readonly assets: string,
  ) {}

  static async open(publicDirectory: string, version: string): Promise<PublishedDataset> {
    const data = join(publicDirectory, 'data');
    const name = (await readdir(data)).find((entry) => entry.startsWith(`${version}-v7-`));
    if (!name) throw new Error(`No published dataset of ${version}`);
    const manifest = JSON.parse(
      await readFile(join(data, name, 'pack-manifest.json'), 'utf8'),
    ) as GeneratedPackManifest;
    return new PublishedDataset(manifest, join(publicDirectory, 'assets', 'sha256'));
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

  /** All cells of an icon sheet, with transparent pixels as 0. */
  async sheet(asset: { url: string; columns: number }): Promise<IconPixels[]> {
    const { data, info } = await sharp(await readFile(join(this.assets, basename(asset.url))))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const { columns } = asset;
    const size = info.width / columns;
    const pixels = new Uint32Array(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.length),
    );
    return Array.from({ length: columns * columns }, (_, index) => {
      const icon = new Uint32Array(size * size);
      const start = Math.floor(index / columns) * size * info.width + (index % columns) * size;
      for (let row = 0; row < size; row++)
        icon.set(
          pixels.subarray(start + row * info.width, start + row * info.width + size),
          row * size,
        );
      for (let p = 0; p < icon.length; p++) if (!(icon[p]! >>> 24)) icon[p] = 0;
      return icon;
    });
  }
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
