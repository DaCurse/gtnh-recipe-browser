import { decode } from '@msgpack/msgpack';
import { mapProgressively } from '../progressive';
import {
  assembleRecordPages,
  decodeRecordPage,
  RECORD_PAGE_TARGET_BYTES,
  recordPageSelections,
} from './recordPages';
import { verifyAssetBytesAsync } from './integrity';
import {
  cacheAsset,
  cacheMetadata,
  getCachedAsset,
  getCachedMetadata,
  removeCachedAsset,
} from './storage';
import type { DatasetAsset, DatasetManifest } from './datasetSchema';

interface AssetLoadProgress {
  loaded: number;
  total: number;
  cached: boolean;
}

type AssetProgressHandler = (progress: AssetLoadProgress) => void;
type RecordPageManifest = Pick<DatasetManifest, 'recordPages'>;

/**
 * Decoded record pages are shared by all repositories in this tab. The
 * durable cache stores compressed bytes, but retaining decoded slices avoids
 * downloading and decoding a shared page again while switching revisions.
 */
const RECORD_PAGE_CACHE_MAX_BYTES = RECORD_PAGE_TARGET_BYTES * 32;
const RECORD_PAGE_CACHE_MAX_ENTRIES = 64;

interface DecodedRecordPage {
  records: readonly Uint8Array[];
  bytes: number;
}

const decodedRecordPages = new Map<string, DecodedRecordPage>();
const decodedRecordPageLoads = new Map<string, Promise<DecodedRecordPage>>();
const physicalAssetLoads = new Map<string, Promise<Uint8Array>>();
let decodedRecordPageBytes = 0;

function abortIfNeeded(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Operation was cancelled', 'AbortError');
}

function touchDecodedRecordPage(hash: string, page: DecodedRecordPage): void {
  decodedRecordPages.delete(hash);
  decodedRecordPages.set(hash, page);
}

function cachedDecodedRecordPage(hash: string): DecodedRecordPage | undefined {
  const page = decodedRecordPages.get(hash);
  if (page) touchDecodedRecordPage(hash, page);
  return page;
}

function cacheDecodedRecordPage(hash: string, page: DecodedRecordPage): void {
  if (page.bytes > RECORD_PAGE_CACHE_MAX_BYTES) return;
  const existing = decodedRecordPages.get(hash);
  if (existing) decodedRecordPageBytes -= existing.bytes;
  decodedRecordPages.delete(hash);
  while (
    decodedRecordPages.size >= RECORD_PAGE_CACHE_MAX_ENTRIES ||
    decodedRecordPageBytes + page.bytes > RECORD_PAGE_CACHE_MAX_BYTES
  ) {
    const oldest = decodedRecordPages.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    const removed = decodedRecordPages.get(oldest);
    decodedRecordPages.delete(oldest);
    decodedRecordPageBytes -= removed?.bytes ?? 0;
  }
  decodedRecordPages.set(hash, page);
  decodedRecordPageBytes += page.bytes;
}

function decodedRecordBytes(records: readonly Uint8Array[]): number {
  return records.reduce((total, record) => total + record.byteLength, 0);
}

async function readResponseBytes(
  response: Response,
  asset: DatasetAsset,
  onProgress: AssetProgressHandler | undefined,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  if (!response.body) {
    abortIfNeeded(signal);
    const bytes = new Uint8Array(await response.arrayBuffer());
    abortIfNeeded(signal);
    onProgress?.({ loaded: bytes.byteLength, total: asset.bytes, cached: false });
    return bytes;
  }

  const bytes = new Uint8Array(asset.bytes);
  const reader = response.body.getReader();
  let loaded = 0;
  try {
    while (true) {
      abortIfNeeded(signal);
      const result = await reader.read();
      if (result.done) break;
      const end = loaded + result.value.byteLength;
      if (end > bytes.byteLength) {
        void reader.cancel().catch(() => {});
        throw new Error(`${asset.id}: size mismatch`);
      }
      bytes.set(result.value, loaded);
      loaded = end;
      onProgress?.({ loaded, total: asset.bytes, cached: false });
    }
  } finally {
    reader.releaseLock();
  }
  abortIfNeeded(signal);
  if (loaded !== bytes.byteLength) throw new Error(`${asset.id}: size mismatch`);
  return bytes;
}

async function fetchPhysicalVerified(
  asset: DatasetAsset,
  manifestUrl: string,
  onProgress?: AssetProgressHandler,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  if (asset.segments !== undefined) {
    throw new Error(`${asset.id}: a physical asset must not contain record-page segments`);
  }
  abortIfNeeded(signal);
  const cached = await getCachedAsset(asset.sha256);
  if (cached) {
    onProgress?.({ loaded: cached.byteLength, total: asset.bytes, cached: true });
    let valid = false;
    try {
      await verifyAssetBytesAsync(asset, cached);
      valid = true;
    } catch {
      // Remove a stale or corrupt record before attempting a clean download.
    }
    abortIfNeeded(signal);
    if (valid) return cached;
    await removeCachedAsset(asset.sha256);
  }

  abortIfNeeded(signal);
  if (!asset.url) throw new Error(`${asset.id}: physical asset has no URL`);
  const url = new URL(asset.url, manifestUrl);
  const { offset } = asset;
  // Browsers handle ranges of one file one at a time if they may keep them, so they may not.
  const response = await fetch(
    url,
    offset === undefined
      ? { signal }
      : {
          signal,
          cache: 'no-store',
          headers: { Range: `bytes=${offset}-${offset + asset.bytes - 1}` },
        },
  );
  if (!response.ok) throw new Error(`Unable to download ${asset.id}: HTTP ${response.status}`);
  // A server without support for ranges sends the whole file.
  const bytes =
    offset !== undefined && response.status !== 206
      ? new Uint8Array(await response.arrayBuffer()).slice(offset, offset + asset.bytes)
      : await readResponseBytes(response, asset, onProgress, signal);
  await verifyAssetBytesAsync(asset, bytes);
  abortIfNeeded(signal);
  await cacheAsset(asset.sha256, bytes);
  return bytes;
}

function loadPhysicalVerified(
  asset: DatasetAsset,
  manifestUrl: string,
  onProgress?: AssetProgressHandler,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  let pending = physicalAssetLoads.get(asset.sha256);
  if (!pending) {
    pending = fetchPhysicalVerified(asset, manifestUrl, onProgress, signal);
    physicalAssetLoads.set(asset.sha256, pending);
    void pending.then(
      () => physicalAssetLoads.delete(asset.sha256),
      () => physicalAssetLoads.delete(asset.sha256),
    );
  }
  return pending;
}

// Published manifests are immutable for the lifetime of a repository.
const validatedPageLists = new WeakSet<readonly DatasetAsset[]>();

function validatedRecordPages(manifest: RecordPageManifest): readonly DatasetAsset[] {
  if (!Array.isArray(manifest.recordPages)) {
    throw new Error('Manifest has no record-page list');
  }
  const pages = manifest.recordPages;
  if (validatedPageLists.has(pages)) return pages;
  const hashes = new Set<string>();
  for (const page of pages) {
    if (
      !page ||
      typeof page.sha256 !== 'string' ||
      page.sha256.length === 0 ||
      !Number.isSafeInteger(page.bytes) ||
      page.bytes < 0 ||
      page.encoding !== 'gzip' ||
      page.url.length === 0 ||
      page.segments !== undefined
    ) {
      throw new Error('Manifest contains an invalid physical record page');
    }
    if (hashes.has(page.sha256)) {
      throw new Error(`Duplicate physical record page ${page.sha256}`);
    }
    hashes.add(page.sha256);
  }
  validatedPageLists.add(pages);
  return pages;
}

export async function decodePhysicalRecordPage(
  page: DatasetAsset,
  manifestUrl: string,
  onProgress: AssetProgressHandler | undefined,
  signal?: AbortSignal,
): Promise<DecodedRecordPage> {
  abortIfNeeded(signal);
  const cached = cachedDecodedRecordPage(page.sha256);
  if (cached) {
    onProgress?.({ loaded: page.bytes, total: page.bytes, cached: true });
    return cached;
  }

  let pending = decodedRecordPageLoads.get(page.sha256);
  if (pending) {
    const decoded = await pending;
    abortIfNeeded(signal);
    onProgress?.({ loaded: page.bytes, total: page.bytes, cached: true });
    return decoded;
  }

  pending = (async () => {
    const bytes = await loadPhysicalVerified(page, manifestUrl, onProgress, signal);
    abortIfNeeded(signal);
    const decodedBytes = page.encoding === 'gzip' ? await decompress(bytes) : bytes;
    abortIfNeeded(signal);
    const records = decodeRecordPage(decodedBytes);
    const decoded: DecodedRecordPage = {
      records,
      bytes: decodedRecordBytes(records),
    };
    if (decoded.bytes > RECORD_PAGE_TARGET_BYTES !== (page.oversizedSingleton === true)) {
      throw new Error(`${page.id}: invalid oversized record-page marker`);
    }
    cacheDecodedRecordPage(page.sha256, decoded);
    return decoded;
  })();
  decodedRecordPageLoads.set(page.sha256, pending);
  void pending.then(
    () => decodedRecordPageLoads.delete(page.sha256),
    () => decodedRecordPageLoads.delete(page.sha256),
  );
  return pending;
}

async function fetchLogicalVerified(
  asset: DatasetAsset,
  manifest: RecordPageManifest,
  manifestUrl: string,
  onProgress?: AssetProgressHandler,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  if (asset.encoding !== 'identity' || asset.url !== '') {
    throw new Error(
      `${asset.id}: logical record-page assets must use identity encoding and an empty URL`,
    );
  }
  if (asset.segments === undefined) {
    throw new Error(`${asset.id}: logical asset has no record-page segments`);
  }

  abortIfNeeded(signal);
  const descriptors = validatedRecordPages(manifest);
  const indices = new Set(recordPageSelections(asset).map(([index]) => index));
  const selectedPages = Array.from(indices, (index) => {
    const page = descriptors[index];
    if (!page)
      throw new Error(
        `${asset.id}: record page index ${String(index)} is absent from the manifest`,
      );
    return { index, page };
  });
  const total = selectedPages.reduce((sum, { page }) => sum + page.bytes, 0);
  let loadedTotal = 0;
  const pages = new Map<number, readonly Uint8Array[]>();
  await mapProgressively(
    selectedPages,
    2,
    async ({ index, page }) => {
      let pageLoaded = 0;
      const report = ({ loaded, cached }: AssetLoadProgress) => {
        const next = Math.max(pageLoaded, Math.min(page.bytes, loaded));
        loadedTotal += next - pageLoaded;
        pageLoaded = next;
        onProgress?.({ loaded: loadedTotal, total, cached });
      };
      const decoded = await decodePhysicalRecordPage(page, manifestUrl, report, signal);
      abortIfNeeded(signal);
      pages.set(index, decoded.records);
      if (pageLoaded < page.bytes) report({ loaded: page.bytes, total: page.bytes, cached: true });
    },
    undefined,
    signal,
  );
  const assembled = assembleRecordPages(asset, pages);
  await verifyAssetBytesAsync(asset, assembled);
  abortIfNeeded(signal);
  return assembled;
}

/**
 * Fetch and verify an asset. Format-7 logical assets are reconstructed from
 * record pages listed by the manifest; ordinary physical assets retain the
 * original URL/SHA behavior.
 *
 * The optional manifest is deliberately last to preserve the existing
 * `(asset, manifestUrl, onProgress, signal)` call shape used by icon loading.
 */
export async function fetchVerified(
  asset: DatasetAsset,
  manifestUrl: string,
  onProgress?: AssetProgressHandler,
  signal?: AbortSignal,
  manifest?: RecordPageManifest,
): Promise<Uint8Array> {
  if (asset.segments !== undefined) {
    if (!manifest) throw new Error(`${asset.id}: record-page manifest is required`);
    return fetchLogicalVerified(asset, manifest, manifestUrl, onProgress, signal);
  }
  return loadPhysicalVerified(asset, manifestUrl, onProgress, signal);
}

export async function fetchJsonNetworkFirst<T>(
  url: string,
  cacheKey: string,
  cachedWaitMs?: number,
): Promise<{ url: string; value: T }> {
  const cached = cachedWaitMs === undefined ? null : await getCachedMetadata<T>(cacheKey);
  const network = (async () => {
    try {
      const response = await fetch(url, { cache: 'no-cache' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const value = (await response.json()) as T;
      const result = { url: response.url || url, value };
      await cacheMetadata(cacheKey, result.url, value);
      return result;
    } catch (networkError) {
      const fallback = cached ?? (await getCachedMetadata<T>(cacheKey));
      if (fallback) return fallback;
      throw networkError;
    }
  })();
  if (!cached || cachedWaitMs === undefined) return network;
  // Continue revalidation in the background; a stalled server cannot delay a cached startup.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      network,
      new Promise<typeof cached>((resolve) => {
        timer = setTimeout(() => resolve(cached), cachedWaitMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function decompress(bytes: Uint8Array): Promise<Uint8Array> {
  const input = Uint8Array.from(bytes).buffer;
  const stream = new Blob([input]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function yieldToBrowser(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

export async function decodeAssetPayload(asset: DatasetAsset, bytes: Uint8Array): Promise<unknown> {
  return decode(asset.encoding === 'gzip' ? await decompress(bytes) : bytes);
}
