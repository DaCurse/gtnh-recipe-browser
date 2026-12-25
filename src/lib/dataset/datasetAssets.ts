import { verifyAssetBytesAsync } from './integrity';
import {
  cacheAsset,
  cacheMetadata,
  getCachedAsset,
  getCachedMetadata,
  hasCachedAsset,
  removeCachedAsset,
} from './storage';
import type { DatasetAsset } from './datasetSchema';

interface AssetLoadProgress {
  loaded: number;
  total: number;
  cached: boolean;
}

type AssetProgressHandler = (progress: AssetLoadProgress) => void;

const assetLoads = new Map<string, Promise<Uint8Array>>();

function abortIfNeeded(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Operation was cancelled', 'AbortError');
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

async function downloadVerified(
  asset: DatasetAsset,
  manifestUrl: string,
  onProgress?: AssetProgressHandler,
  signal?: AbortSignal,
): Promise<Uint8Array> {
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
  if (!asset.url) throw new Error(`${asset.id}: the asset has no URL`);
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
  try {
    await cacheAsset(asset.sha256, bytes);
  } catch (error) {
    // A full or blocked storage must not keep anyone from browsing.
    console.warn(`Unable to keep ${asset.id} on this device`, error);
  }
  return bytes;
}

/**
 * Reads an asset from this device or the network and checks it. Callers share one download.
 * It is kept on this device if there is room.
 */
export function fetchVerified(
  asset: DatasetAsset,
  manifestUrl: string,
  onProgress?: AssetProgressHandler,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  let pending = assetLoads.get(asset.sha256);
  if (!pending) {
    pending = downloadVerified(asset, manifestUrl, onProgress, signal);
    assetLoads.set(asset.sha256, pending);
    void pending.then(
      () => assetLoads.delete(asset.sha256),
      () => assetLoads.delete(asset.sha256),
    );
  }
  return pending;
}

/** Makes sure that this device keeps an asset. Fails if there is no room for it. */
export async function storeVerified(
  asset: DatasetAsset,
  manifestUrl: string,
  onProgress?: AssetProgressHandler,
  signal?: AbortSignal,
): Promise<void> {
  const bytes = await fetchVerified(asset, manifestUrl, onProgress, signal);
  if (!(await hasCachedAsset(asset.sha256))) await cacheAsset(asset.sha256, bytes);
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
