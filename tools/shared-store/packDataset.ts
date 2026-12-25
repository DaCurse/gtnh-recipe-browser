/** Reads a dataset as the pack builder writes it, which the shared store is made from. */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { decode } from '@msgpack/msgpack';
import type { GeneratedPackManifest, ImmutableAsset } from '../pack-builder/manifest';
import { readLogicalAsset } from '../pack-builder/recordPages';
import { SHEET_PIXELS, type CatalogOrder } from '../../src/lib/dataset/store/storeFormat';
import { readIconSheet, readSheetHashes, type IconPixels } from './sheets';
import { inParallel, readAhead } from './storeFiles';

export interface IconPlace {
  sheetId: string;
  index: number;
}

export type Shard = Record<string, unknown>;

/** A decoded sheet takes 4 MB. */
const SHEETS_AHEAD = 12;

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

  /** Where files for the store are made. A killed run leaves them here, not on the site. */
  get workFolder(): string {
    return `${this.directory}.store`;
  }

  /** What decides the order of the item list. */
  async order(): Promise<CatalogOrder> {
    const { sourceDataSha256, registryIds, subtypes, blocks } = JSON.parse(
      await readFile(join(this.directory, 'catalog-order.json'), 'utf8'),
    ) as {
      sourceDataSha256: string;
      registryIds: Record<string, number>;
      subtypes?: string[];
      blocks?: CatalogOrder['blocks'];
    };
    if (sourceDataSha256 !== this.manifest.source.dataSha256)
      throw new Error(`The item order of ${this.manifest.datasetId} is from another export`);
    return {
      registryIds: Object.entries(registryIds),
      ...(subtypes && { subtypes }),
      ...(blocks && { blocks }),
    };
  }

  /** The parts that the pack holds ready, for multiblocks and the mobs of quests. */
  async readyParts(): Promise<Array<[key: string, value: unknown]>> {
    const { multiblocksSha256, questMobsSha256 } = this.manifest.source;
    const parts: Array<[string, unknown]> = [];
    for (const [name, digest] of [
      ['multiblocks.mpk', multiblocksSha256],
      ['quest-mobs.mpk', questMobsSha256],
    ] as const) {
      if (!digest) continue;
      const bytes = await readFile(join(this.directory, name));
      if (createHash('sha256').update(bytes).digest('hex') !== digest)
        throw new Error(`${name} of ${this.manifest.datasetId} is from another export`);
      parts.push(...(decode(bytes) as Array<[string, unknown]>));
    }
    return parts;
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

  /** The hash of every cell of these sheets, by the hash of the sheet. */
  async pictureHashes(sheets: Iterable<string>): Promise<Map<string, string[]>> {
    const wanted = new Set(sheets);
    const used = this.manifest.iconSheets.filter(({ sha256 }) => wanted.has(sha256));
    return new Map(
      await inParallel(used, SHEETS_AHEAD, async ({ sha256, url, columns }) => {
        const hashes = await readSheetHashes(join(this.assets, basename(url)), columns);
        return [sha256, hashes] as const;
      }),
    );
  }

  /** The pictures of these `sheet:cell`s, sheet by sheet, because all need too much memory. */
  async *pictures(cells: Iterable<string>): AsyncGenerator<[cell: string, pixels: IconPixels]> {
    const wanted = Map.groupBy(cells, (cell) => cell.slice(0, 64));
    const used = this.manifest.iconSheets.filter(({ sha256 }) => wanted.has(sha256));
    const sheets = readAhead(used, SHEETS_AHEAD, ({ url, columns }) =>
      readIconSheet(join(this.assets, basename(url)), columns),
    );
    for await (const [{ sha256 }, icons] of sheets)
      for (const cell of wanted.get(sha256)!) yield [cell, icons[Number(cell.slice(65))]!];
  }

  get iconSize(): number {
    const columns = new Set(this.manifest.iconSheets.map((sheet) => sheet.columns));
    if (columns.size !== 1) throw new Error('Icon sizes differ in one dataset');
    return SHEET_PIXELS / [...columns][0]!;
  }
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
