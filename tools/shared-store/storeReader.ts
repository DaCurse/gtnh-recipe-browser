/**
 * Reads a shared store in the browser or in Node. Fetches only the byte ranges
 * it needs, checks each one against its hash and never needs a whole file.
 */
import { restoreCalculatedIds } from './calculatedIds';
import { decodeColumns } from './columns';
import { decodeIconPack } from './iconCodec';
import { restoreRecordOrder } from './recordOrder';
import {
  DETAILS_PER_PART,
  ICONS_PER_PACK,
  type DetailsPart,
  type IconPackEntry,
  type StartPart,
  type StorePart,
  type StoreVersion,
} from './storeFormat';
import { decompressWith, type Decompress } from './zstd';

export interface StoreSource {
  /** Bytes of a file. Implementations decide what to keep on the device. */
  range(file: string, offset: number, length: number): Promise<Uint8Array>;
  decompress: Decompress;
  sha256(bytes: Uint8Array): Promise<string> | string;
}

const NO_GOODS = { ids: [] };

export class StoreReader {
  private goodsIds?: Promise<string[]>;
  private goodsNumbers?: Promise<Map<string, number>>;
  private readonly parts: Map<string, number>;
  private readonly packs = new Map<number, Promise<Array<IconPackEntry & { offset: number }>>>();

  constructor(
    readonly version: StoreVersion,
    private readonly source: StoreSource,
  ) {
    this.parts = new Map(version.parts.map(({ key }, index) => [key, index]));
  }

  private async verified(file: number, offset: number, length: number, sha256: string) {
    const { name } = this.version.files[file]!;
    const bytes = await this.source.range(name, offset, length);
    if ((await this.source.sha256(bytes)) !== sha256) throw new Error(`Damaged data in ${name}`);
    return bytes;
  }

  /** The column data of a part, with older parts it builds on read at the same time. */
  async columns(key: string): Promise<Uint8Array> {
    const index = this.parts.get(key);
    if (index === undefined) throw new Error(`${this.version.version} has no part ${key}`);
    const chain: StorePart[] = [];
    for (let next: number | undefined = index; next !== undefined;) {
      const part: StorePart = this.version.parts[next]!;
      chain.unshift(part);
      next = part.prefix;
    }
    const frames = await Promise.all(
      chain.map(({ file, offset, length, sha256 }) => this.verified(file, offset, length, sha256)),
    );
    let content: Uint8Array | undefined;
    chain.forEach((part, position) => {
      content = decompressWith(this.source.decompress, frames[position]!, part.size, content);
    });
    return content!;
  }

  /** Goods and groups by number. */
  goods(): Promise<string[]> {
    return (this.goodsIds ??= Promise.all(
      this.version.line.map(async (version) =>
        decodeColumns(await this.columns(`ids:${version}`), NO_GOODS),
      ),
    ).then((added) => added.flat() as string[]));
  }

  private numbers(): Promise<Map<string, number>> {
    return (this.goodsNumbers ??= this.goods().then(
      (ids) => new Map(ids.map((id, index) => [id, index])),
    ));
  }

  /** With `shown`, a part has only the recipes and pages it accepts, which is faster. */
  async part(key: string, shown?: (record: Record<string, unknown>) => boolean): Promise<unknown> {
    const [ids, columns] = await Promise.all([this.goods(), this.columns(key)]);
    return restoreRecordOrder(restoreCalculatedIds(decodeColumns(columns, { ids })[0], shown));
  }

  start(): Promise<StartPart> {
    return this.part('start') as Promise<StartPart>;
  }

  async detailsKey(goodsId: string): Promise<string> {
    const number = (await this.numbers()).get(goodsId);
    if (number === undefined) throw new Error(`Unknown item ${goodsId}`);
    return `details-${Math.floor(number / DETAILS_PER_PART)}`;
  }

  async details(goodsId: string): Promise<DetailsPart['goods'][number] | undefined> {
    const part = (await this.part(await this.detailsKey(goodsId))) as DetailsPart;
    return part.goods.find(({ id }) => id === goodsId);
  }

  /** Position in `line` and number of the pack that holds an icon. */
  iconPack(icon: number): { line: number; pack: number; index: number } {
    const line = this.version.icons.findIndex(
      ({ first, count }) => icon >= first && icon < first + count,
    );
    if (line < 0) throw new Error(`Unknown icon ${icon}`);
    const local = icon - this.version.icons[line]!.first;
    return { line, pack: Math.floor(local / ICONS_PER_PACK), index: local % ICONS_PER_PACK };
  }

  async readIconPack(line: number, pack: number): Promise<Uint32Array[]> {
    let index = this.packs.get(line);
    if (!index) {
      index = this.columns(`packs:${this.version.line[line]!}`).then((bytes) => {
        let offset = 0;
        return (decodeColumns(bytes, NO_GOODS) as IconPackEntry[]).map((entry) => ({
          ...entry,
          offset: (offset += entry.length) - entry.length,
        }));
      });
      this.packs.set(line, index);
    }
    const { offset, length, sha256 } = (await index)[pack]!;
    const bytes = await this.verified(this.version.icons[line]!.file, offset, length, sha256);
    return decodeIconPack(bytes, this.version.iconSize);
  }
}
