/**
 * Reads a shared store in the browser or in Node. Asks its source only for the
 * parts it needs and never needs a whole file.
 */
import { restoreCalculatedIds } from './calculatedIds';
import { decodeColumns } from './columns';
import { restoreRecordOrder } from './recordOrder';
import { DETAILS_PER_PART, type StorePart, type StoreVersion } from './storeFormat';
import { decompressWith, type Decompress } from './zstd';

export interface StoreSource {
  /** The verified bytes of a part. Implementations decide what to keep on the device. */
  read(part: StorePart): Promise<Uint8Array>;
  decompress: Decompress;
}

const NO_GOODS = { ids: [] };

export class StoreReader {
  private goodsIds?: Promise<string[]>;
  private goodsNumbers?: Promise<Map<string, number>>;
  private readonly parts: Map<string, number>;

  constructor(
    readonly version: StoreVersion,
    private readonly source: StoreSource,
  ) {
    this.parts = new Map(version.parts.map(({ key }, index) => [key, index]));
  }

  has(key: string): boolean {
    return this.parts.has(key);
  }

  /** A part and the older parts it builds on, oldest first. */
  chain(key: string): StorePart[] {
    const chain: StorePart[] = [];
    let next = this.parts.get(key);
    if (next === undefined)
      throw new Error(`${this.version.manifest.gtnhVersion} has no part ${key}`);
    while (next !== undefined) {
      const part: StorePart = this.version.parts[next]!;
      chain.unshift(part);
      next = part.prefix;
    }
    return chain;
  }

  /** Every part that reading `key` needs. */
  needed(key: string): StorePart[] {
    return [...this.version.line.map((version) => `ids:${version}`), key].flatMap((name) =>
      this.chain(name),
    );
  }

  async columns(key: string): Promise<Uint8Array> {
    const chain = this.chain(key);
    const frames = await Promise.all(chain.map((part) => this.source.read(part)));
    let content: Uint8Array | undefined;
    chain.forEach((part, position) => {
      content = decompressWith(this.source.decompress, frames[position]!, part.size, content);
    });
    return content!;
  }

  /** Goods and groups by number. */
  goods(): Promise<string[]> {
    if (!this.goodsIds) {
      this.goodsIds = Promise.all(
        this.version.line.map(async (version) =>
          decodeColumns(await this.columns(`ids:${version}`), NO_GOODS),
        ),
      ).then((added) => added.flat() as string[]);
      this.goodsIds.catch(() => (this.goodsIds = undefined));
    }
    return this.goodsIds;
  }

  private numbers(): Promise<Map<string, number>> {
    if (!this.goodsNumbers) {
      this.goodsNumbers = this.goods().then((ids) => new Map(ids.map((id, index) => [id, index])));
      this.goodsNumbers.catch(() => (this.goodsNumbers = undefined));
    }
    return this.goodsNumbers;
  }

  async part(key: string): Promise<unknown> {
    const [ids, columns] = await Promise.all([this.goods(), this.columns(key)]);
    return restoreRecordOrder(restoreCalculatedIds(decodeColumns(columns, { ids })[0]));
  }

  async detailsKey(goodsId: string): Promise<string> {
    const number = (await this.numbers()).get(goodsId);
    if (number === undefined) throw new Error(`Unknown item ${goodsId}`);
    return `details-${Math.floor(number / DETAILS_PER_PART)}`;
  }
}
