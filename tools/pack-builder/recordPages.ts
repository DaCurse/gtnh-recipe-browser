import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { compressRecords } from './compressionCache';
import { decode, Encoder } from '@msgpack/msgpack';
import type { RecordPageSelection } from '../../src/lib/dataset/datasetSchema';
import {
  assembleRecordPages,
  compactRecordPageSelections,
  decodeRecordPage,
  recordPageSelections,
  RECORD_PAGE_TARGET_BYTES,
} from './recordPageFormat';
import type { GeneratedPackManifest, ImmutableAsset, RecordPageFamily } from './manifest';

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const partitioned = (family: RecordPageFamily) =>
  family === 'goods-details' || family === 'ingredient-groups';

function collectionHeader(length: number, map = false): Uint8Array {
  if (length < 16) return Uint8Array.of((map ? 0x80 : 0x90) + length);
  if (length <= 65535) return Uint8Array.of(map ? 0xde : 0xdc, length >>> 8, length & 255);
  return Uint8Array.of(
    map ? 0xdf : 0xdd,
    length >>> 24,
    (length >>> 16) & 255,
    (length >>> 8) & 255,
    length & 255,
  );
}

/** One for all records, because a new one costs more than most of them. */
const encoder = new Encoder();
const encode = (value: unknown) => encoder.encode(value);

/** Split only between complete top-level records; length headers are independent. */
function recordsOf(value: Record<string, unknown>): Uint8Array[] {
  const entries = Object.entries(value);
  const records = [collectionHeader(entries.length, true)];
  for (const [key, child] of entries) {
    records.push(encode(key));
    if (Array.isArray(child)) {
      records.push(collectionHeader(child.length));
      for (const record of child) records.push(encode(record));
    } else {
      records.push(encode(child));
    }
  }
  return records;
}

/** Packs the records of every shard into physical pages. Shards of one family share records. */
export async function buildRecordPages(
  assets: readonly ImmutableAsset[],
  directory: string,
  baseUrl: string,
): Promise<ImmutableAsset[]> {
  const locations = new Map<string, [page: number, index: number]>();
  const pages: ImmutableAsset[] = [];
  let pending: Uint8Array[] = [];
  let pendingSize = 0;
  let pendingFamily: RecordPageFamily | undefined;
  await mkdir(directory, { recursive: true });
  const flush = async () => {
    if (!pending.length) return;
    const bytes = compressRecords(encode(pending));
    const hash = digest(bytes);
    await writeFile(join(directory, hash), bytes);
    pages.push({
      id: `page-${hash}`,
      sha256: hash,
      bytes: bytes.length,
      encoding: 'gzip',
      mediaType: 'application/msgpack',
      url: `${baseUrl.replace(/\/$/, '')}/assets/sha256/${hash}`,
      family: pendingFamily,
      ...(pending.length === 1 && pendingSize > RECORD_PAGE_TARGET_BYTES
        ? { oversizedSingleton: true }
        : {}),
    });
    pending = [];
    pendingSize = 0;
  };
  for (const asset of assets) {
    const family = asset.family ?? 'bootstrap';
    if (pendingFamily !== family) await flush();
    const input = await readFile(join(directory, basename(asset.url)));
    const raw = asset.encoding === 'gzip' ? gunzipSync(input) : input;
    const records = recordsOf(decode(raw) as Record<string, unknown>);
    if (!Buffer.concat(records).equals(raw))
      throw new Error(`${asset.id}: record encoding changed`);
    const isolated = partitioned(family);
    if (isolated) await flush();
    pendingFamily = family;
    const segments: RecordPageSelection[] = [];
    for (const record of records) {
      const key = isolated
        ? `${family}:${asset.id}:${digest(record)}`
        : `${family}:${digest(record)}`;
      let location = locations.get(key);
      if (!location) {
        if (pendingSize + record.length > RECORD_PAGE_TARGET_BYTES) await flush();
        location = [pages.length, pending.length];
        locations.set(key, location);
        pending.push(record);
        pendingSize += record.length;
      }
      const [page, index] = location;
      const previous = segments.at(-1);
      if (previous && previous[0] === page && previous[1] + previous[2] === index) previous[2]++;
      else segments.push([page, index, 1]);
    }
    if (isolated) await flush();
    Object.assign(asset, {
      segments: compactRecordPageSelections(segments),
      sha256: digest(raw),
      bytes: raw.length,
      encoding: 'identity',
      url: '',
    });
  }
  await flush();
  return pages;
}

const verifiedPages = new WeakMap<GeneratedPackManifest, Map<string, Promise<Uint8Array[]>>>();

export async function readLogicalAsset(
  asset: Pick<ImmutableAsset, 'id' | 'segments' | 'sha256' | 'url' | 'bytes' | 'encoding'>,
  manifest: GeneratedPackManifest,
  directory: string,
): Promise<Uint8Array> {
  if (!asset.segments) throw new Error(`${asset.id}: logical asset has no page selections`);
  let cache = verifiedPages.get(manifest);
  if (!cache) {
    cache = new Map();
    verifiedPages.set(manifest, cache);
  }
  const pages = new Map<number, Uint8Array[]>();
  for (const index of new Set(recordPageSelections(asset).map(([index]) => index))) {
    const descriptor = manifest.recordPages?.[index];
    if (!descriptor) throw new Error(`${asset.id}: record page absent from manifest`);
    const hash = descriptor.sha256;
    const key = `${resolve(directory)}:${hash}`;
    let loaded = cache.get(key);
    if (!loaded) {
      loaded = (async () => {
        const bytes = await readFile(join(directory, hash));
        if (bytes.length !== descriptor.bytes || digest(bytes) !== hash)
          throw new Error(`${hash}: corrupt record page`);
        return decodeRecordPage(gunzipSync(bytes));
      })();
      cache.set(key, loaded);
    }
    pages.set(index, await loaded);
  }
  const bytes = assembleRecordPages(asset, pages);
  if (digest(bytes) !== asset.sha256)
    throw new Error(`${asset.id}: reconstructed integrity mismatch`);
  return bytes;
}
