/** Runs inside the browser of `run.mjs` and compares today's datasets with the store. */
import { decode, encode } from '@msgpack/msgpack';
import { ZSTDDecoder } from 'zstddec';
import type { GeneratedPackManifest, ImmutableAsset } from '../../pack-builder/manifest';
import {
  assembleRecordPages,
  decodeRecordPage,
  recordPageSelections,
} from '../../../src/lib/dataset/recordPages';
import type { StoreVersion } from '../storeFormat';
import { StoreReader } from '../storeReader';
import { iconSheetPng } from '../iconSheet';

let requests = 0;
let received = 0;

async function download(url: string, range?: [offset: number, length: number]) {
  const response = await fetch(url, {
    cache: 'no-store',
    ...(range ? { headers: { Range: `bytes=${range[0]}-${range[0] + range[1] - 1}` } } : {}),
  });
  if (response.status !== (range ? 206 : 200)) throw new Error(`${url}: ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  requests++;
  received += bytes.length;
  return bytes;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The published format, read the way the app reads it. */
class PublishedReader {
  private readonly pages = new Map<number, Promise<Uint8Array[]>>();
  private constructor(readonly manifest: GeneratedPackManifest) {}

  static async open(version: string) {
    const directory = await (await fetch(`/published/${version}`)).text();
    const bytes = await download(`/public/data/${directory}/pack-manifest.json`);
    return new PublishedReader(JSON.parse(new TextDecoder().decode(bytes)));
  }

  private page(index: number): Promise<Uint8Array[]> {
    let page = this.pages.get(index);
    if (!page) {
      const { sha256: hash } = this.manifest.recordPages[index]!;
      page = download(`/public/assets/sha256/${hash}`).then(async (bytes) => {
        if ((await sha256(bytes)) !== hash) throw new Error('Damaged page');
        return decodeRecordPage(await gunzip(bytes));
      });
      this.pages.set(index, page);
    }
    return page;
  }

  async shard(asset: ImmutableAsset): Promise<Record<string, unknown>> {
    const indexes = [...new Set(recordPageSelections(asset).map(([index]) => index))];
    const pages = new Map(
      await Promise.all(indexes.map(async (index) => [index, await this.page(index)] as const)),
    );
    return decode(assembleRecordPages(asset, pages)) as Record<string, unknown>;
  }
}

let zstd: Promise<ZSTDDecoder> | undefined;

async function openStore(version: string): Promise<StoreReader> {
  zstd ??= (async () => {
    const decoder = new ZSTDDecoder();
    await decoder.init();
    return decoder;
  })();
  const [decoder, description] = await Promise.all([zstd, download(`/store/${version}.json`)]);
  return new StoreReader(JSON.parse(new TextDecoder().decode(description)) as StoreVersion, {
    range: (file, offset, length) => download(`/store/${file}`, [offset, length]),
    decompress: (frame, size) => decoder.decode(frame, size),
    sha256,
  });
}

async function measured<T>(work: () => Promise<T>) {
  requests = 0;
  received = 0;
  const started = performance.now();
  const value = await work();
  return { value, ms: Math.round(performance.now() - started), requests, bytes: received };
}

let kept: unknown;

const bench = {
  async startToday(version: string) {
    const { value, ...result } = await measured(async () => {
      const reader = await PublishedReader.open(version);
      const shards = [];
      for (const asset of reader.manifest.catalogAssets) shards.push(await reader.shard(asset));
      return { reader, shards };
    });
    kept = value;
    return result;
  },
  async startStore(version: string) {
    const { value, ...result } = await measured(async () => {
      const reader = await openStore(version);
      return { reader, start: await reader.start() };
    });
    kept = value;
    return result;
  },
  /** Item details and the first recipe shard that makes the item, after startup. */
  async itemsToday(version: string, items: ReadonlyArray<{ id: string; prefix: string }>) {
    const { manifest } = await PublishedReader.open(version);
    const results = [];
    for (const { id, prefix } of items) {
      const reader = Object.assign(Object.create(PublishedReader.prototype), {
        manifest,
        pages: new Map(),
      }) as PublishedReader;
      const result = await measured(async () => {
        const shard = await reader.shard(
          manifest.goodsDetailShards.find((asset) => asset.prefix === prefix)!,
        );
        const goods = (shard.goods as Array<Record<string, unknown>>).find(
          (entry) => entry.id === id,
        )!;
        const lists = shard.lists as Array<{ id: string; values: string[] }>;
        const reference = (goods.listRefs as Record<string, string> | undefined)?.productionShards;
        const shards =
          (goods.productionShards as string[] | undefined) ??
          lists.find((list) => list.id === reference)!.values;
        return reader.shard(manifest.recipeShards.find((asset) => asset.id === shards[0])!);
      });
      results.push({ ...result, value: undefined });
    }
    return results;
  },
  async itemsStore(version: string, items: ReadonlyArray<{ id: string }>) {
    const reader = await openStore(version);
    await reader.detailsKey(items[0]!.id);
    const results = [];
    for (const { id } of items) {
      const result = await measured(async () => {
        const goods = (await reader.details(id))!;
        const shards =
          (goods.productionShards as string[] | undefined) ??
          (goods.listRefs as Record<string, string[]>).productionShards!;
        return reader.part(shards[0]!, ({ outputs }) =>
          (outputs as Array<{ goodsId: string }>).some(({ goodsId }) => goodsId === id),
        );
      });
      results.push({ ...result, value: undefined });
    }
    return results;
  },
  /** Decodes a share of the store and compares it with what Node got. */
  async verify(version: string, share: number, shares: number) {
    const reader = await openStore(version);
    const expected = (await (await fetch(`/store/work/${version}.hashes.json`)).json()) as {
      parts: Record<string, string>;
      icons: string[][];
    };
    let parts = 0;
    for (const [index, [key, hash]] of Object.entries(expected.parts).entries()) {
      if (index % shares !== share) continue;
      if ((await sha256(encode(await reader.part(key)))) !== hash)
        throw new Error(`${version}: ${key} differs`);
      parts++;
    }
    let packs = 0;
    for (const [line, hashes] of expected.icons.entries())
      for (const [pack, hash] of hashes.entries()) {
        if (pack % shares !== share) continue;
        const icons = await reader.readIconPack(line, pack);
        const bytes = new Uint8Array(icons.length * icons[0]!.byteLength);
        icons.forEach((icon, index) =>
          bytes.set(
            new Uint8Array(icon.buffer, icon.byteOffset, icon.byteLength),
            index * icon.byteLength,
          ),
        );
        if ((await sha256(bytes)) !== hash)
          throw new Error(`${version}: icon pack ${pack} differs`);
        packs++;
      }
    return { parts, packs };
  },
  /** From compressed bytes to a picture that the page can show. */
  async icons(version: string, count: number) {
    const reader = await openStore(version);
    const packs = Math.ceil(reader.version.icons.at(-1)!.count / 64);
    const line = reader.version.icons.length - 1;
    await reader.readIconPack(line, 0);
    const times = { decode: 0, png: 0, show: 0, bytes: 0, pngBytes: 0 };
    for (let index = 0; index < count; index++) {
      const pack = Math.floor((index * packs) / count);
      const result = await measured(() => reader.readIconPack(line, pack));
      times.decode += result.ms;
      times.bytes += result.bytes;
      let started = performance.now();
      const png = iconSheetPng(result.value, reader.version.iconSize);
      times.png += performance.now() - started;
      times.pngBytes += png.size;
      started = performance.now();
      (await createImageBitmap(png)).close();
      times.show += performance.now() - started;
    }
    const { iconSheets } = (await PublishedReader.open(version)).manifest;
    const today = { load: 0, show: 0, bytes: 0 };
    for (let index = 0; index < count; index++) {
      const sheet = iconSheets[Math.floor((index * iconSheets.length) / count)]!;
      const result = await measured(() => download(`/public/assets/sha256/${sheet.sha256}`));
      today.load += result.ms;
      today.bytes += result.bytes;
      const started = performance.now();
      const blob = new Blob([result.value as Uint8Array<ArrayBuffer>], { type: 'image/webp' });
      (await createImageBitmap(blob)).close();
      today.show += performance.now() - started;
    }
    const average = <T extends Record<string, number>>(sums: T) =>
      Object.fromEntries(
        Object.entries(sums).map(([key, value]) => [key, Math.round((value / count) * 10) / 10]),
      );
    return { count, store: average(times), today: average(today) };
  },
  /** Whether a decoded icon has the same pixels after the browser reads its picture. */
  async picture(version: string) {
    const reader = await openStore(version);
    const icons = await reader.readIconPack(0, 40);
    const { iconSize } = reader.version;
    const bitmap = await createImageBitmap(iconSheetPng(icons, iconSize), {
      premultiplyAlpha: 'none',
    });
    const canvas = new OffscreenCanvas(iconSize, iconSize);
    const context = canvas.getContext('webgl2')!;
    const texture = context.createTexture();
    context.bindTexture(context.TEXTURE_2D, texture);
    context.texImage2D(
      context.TEXTURE_2D,
      0,
      context.RGBA,
      context.RGBA,
      context.UNSIGNED_BYTE,
      bitmap,
    );
    context.bindFramebuffer(context.FRAMEBUFFER, context.createFramebuffer());
    context.framebufferTexture2D(
      context.FRAMEBUFFER,
      context.COLOR_ATTACHMENT0,
      context.TEXTURE_2D,
      texture,
      0,
    );
    const pixels = new Uint8Array(bitmap.width * bitmap.height * 4);
    context.readPixels(
      0,
      0,
      bitmap.width,
      bitmap.height,
      context.RGBA,
      context.UNSIGNED_BYTE,
      pixels,
    );
    const colors = new Uint32Array(pixels.buffer);
    let different = 0;
    icons.forEach((icon, index) => {
      const x = (index % 8) * iconSize;
      const y = Math.floor(index / 8) * iconSize;
      for (let p = 0; p < icon.length; p++)
        if (colors[(y + Math.floor(p / iconSize)) * bitmap.width + x + (p % iconSize)] !== icon[p])
          different++;
    });
    return { pixels: icons.length * iconSize * iconSize, different };
  },
  release() {
    kept = undefined;
    return kept;
  },
};

export type Bench = typeof bench;
Object.assign(globalThis, { bench });
