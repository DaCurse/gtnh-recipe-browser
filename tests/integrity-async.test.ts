import 'fake-indexeddb/auto';
import { cacheAsset, getCachedAsset } from '../src/lib/dataset/storage';
import { fetchVerified, storeVerified } from '../src/lib/dataset/datasetAssets';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assetDigest, verifyAssetBytesAsync } from '../src/lib/dataset/integrity';

afterEach(() => vi.unstubAllGlobals());
describe('asynchronous asset integrity', () => {
  it('rejects partial and oversized downloads before caching a verified retry', async () => {
    const bytes = new Uint8Array([51, 52, 53, 54]);
    const asset = {
      id: 'streamed',
      bytes: bytes.length,
      sha256: assetDigest(bytes),
      encoding: 'identity' as const,
      url: 'streamed.bin',
    };
    const stream = (...chunks: Uint8Array[]) =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const chunk of chunks) controller.enqueue(chunk);
            controller.close();
          },
        }),
      );
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(stream(bytes.subarray(0, 2)))
        .mockResolvedValueOnce(stream(bytes, Uint8Array.of(55)))
        .mockResolvedValueOnce(stream(bytes.subarray(0, 2), bytes.subarray(2))),
    );
    const manifest = 'https://fixture/manifest.json';
    await expect(fetchVerified(asset, manifest)).rejects.toThrow('size mismatch');
    await expect(fetchVerified(asset, manifest)).rejects.toThrow('size mismatch');
    expect(await getCachedAsset(asset.sha256)).toBeNull();

    const progress: number[] = [];
    await expect(
      fetchVerified(asset, manifest, ({ loaded }) => progress.push(loaded)),
    ).resolves.toEqual(bytes);
    expect(progress).toEqual([2, 4]);
    expect(await getCachedAsset(asset.sha256)).toEqual(bytes);
  });

  it('hands out a download that a full device cannot keep, but does not call it stored', async () => {
    const bytes = new Uint8Array([61, 62, 63]);
    const asset = {
      id: 'homeless',
      bytes: bytes.length,
      sha256: assetDigest(bytes),
      encoding: 'identity' as const,
      url: 'homeless.bin',
    };
    const manifest = 'https://fixture/manifest.json';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(bytes)),
    );
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded', 'QuotaExceededError');
    });
    await expect(fetchVerified(asset, manifest)).resolves.toEqual(bytes);
    await expect(storeVerified(asset, manifest)).rejects.toMatchObject({
      name: 'QuotaExceededError',
    });
    put.mockRestore();
    expect(await getCachedAsset(asset.sha256)).toBeNull();
    await storeVerified(asset, manifest);
    expect(await getCachedAsset(asset.sha256)).toEqual(bytes);
  });

  it('verifies only the selected byte range with native SHA-256', async () => {
    const whole = new Uint8Array([99, 1, 2, 3, 88]);
    const bytes = whole.subarray(1, 4);
    const descriptor = { id: 'slice', bytes: 3, sha256: assetDigest(bytes) };
    await expect(verifyAssetBytesAsync(descriptor, bytes)).resolves.toBeUndefined();
    await expect(verifyAssetBytesAsync(descriptor, new Uint8Array([1, 2, 4]))).rejects.toThrow(
      'integrity check failed',
    );
    await expect(verifyAssetBytesAsync(descriptor, whole)).rejects.toThrow('size mismatch');
    expect(whole).toEqual(new Uint8Array([99, 1, 2, 3, 88]));
  });

  it('does not evict a valid cached asset when navigation aborts during native verification', async () => {
    const bytes = new Uint8Array([20, 30, 40]);
    const sha256 = assetDigest(bytes);
    await cacheAsset(sha256, bytes);
    const native = globalThis.crypto;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const digest = vi.fn(async (algorithm: AlgorithmIdentifier, input: BufferSource) => {
      await gate;
      return native.subtle.digest(algorithm, input);
    });
    vi.stubGlobal('crypto', { subtle: { digest } });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const descriptor = {
      id: 'cached',
      bytes: bytes.length,
      sha256,
      encoding: 'identity' as const,
      url: 'cached.bin',
    };
    const controller = new AbortController();
    const pending = fetchVerified(
      descriptor,
      'https://fixture/manifest.json',
      undefined,
      controller.signal,
    );
    await vi.waitFor(() => expect(digest).toHaveBeenCalled());
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    release();
    await rejected;
    expect(await getCachedAsset(sha256)).toEqual(bytes);
    await expect(fetchVerified(descriptor, 'https://fixture/manifest.json')).resolves.toEqual(
      bytes,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('goes on with a shared download until everyone cancels', async () => {
    const bytes = new Uint8Array([4, 5, 6]);
    const asset = {
      id: 'shared',
      bytes: bytes.length,
      sha256: assetDigest(bytes),
      encoding: 'identity' as const,
      url: 'shared.bin',
    };
    const manifest = 'https://fixture/manifest.json';
    let answer!: (response: Response) => void;
    const signals: AbortSignal[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((_: URL, { signal }: { signal: AbortSignal }) => {
        signals.push(signal);
        return new Promise<Response>((resolve, reject) => {
          answer = resolve;
          signal.addEventListener('abort', () => reject(signal.reason as Error));
        });
      }),
    );
    const cancelled = { name: 'AbortError' };
    const install = new AbortController();
    const installing = fetchVerified(asset, manifest, undefined, install.signal);
    const alone = expect(installing).rejects.toMatchObject(cancelled);
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    install.abort();
    await alone;
    expect(signals[0]!.aborted).toBe(true);

    const second = new AbortController();
    const joined = expect(
      fetchVerified(asset, manifest, undefined, second.signal),
    ).rejects.toMatchObject(cancelled);
    const progress: number[] = [];
    const page = fetchVerified(asset, manifest, ({ loaded }) => progress.push(loaded));
    await vi.waitFor(() => expect(signals).toHaveLength(2));
    second.abort();
    await joined;
    expect(signals[1]!.aborted).toBe(false);
    answer(new Response(bytes));
    await expect(page).resolves.toEqual(bytes);
    expect(progress.at(-1)).toBe(3);
  });

  it('retains integrity verification when native crypto is unavailable', async () => {
    vi.stubGlobal('crypto', undefined);
    const bytes = new Uint8Array([7, 8, 9]);
    await expect(
      verifyAssetBytesAsync({ id: 'fallback', bytes: 3, sha256: assetDigest(bytes) }, bytes),
    ).resolves.toBeUndefined();
    await expect(
      verifyAssetBytesAsync({ id: 'fallback', bytes: 3, sha256: '0'.repeat(64) }, bytes),
    ).rejects.toThrow('integrity check failed');
  });
});
