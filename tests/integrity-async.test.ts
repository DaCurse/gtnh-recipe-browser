import 'fake-indexeddb/auto';
import { gzipSync } from 'node:zlib';
import { encode } from '@msgpack/msgpack';
import { cacheAsset, getCachedAsset } from '../src/lib/dataset/storage';
import { fetchVerified } from '../src/lib/dataset/datasetAssets';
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

  it('overlaps physical page loads and assembles verified bytes in selection order', async () => {
    const records = [encode('first page fixture'), encode('second page fixture')];
    const bodies = records.map((record) => new Uint8Array(gzipSync(encode([record]))));
    const recordPages = bodies.map((bytes, index) => ({
      id: `fixture-page-${index}`,
      sha256: assetDigest(bytes),
      bytes: bytes.length,
      encoding: 'gzip' as const,
      url: `page-${index}.mpk`,
    }));
    let releaseFirst!: () => void;
    const firstPage = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const fetch = vi.fn(async (url: URL) => {
      const index = url.pathname.endsWith('page-0.mpk') ? 0 : 1;
      if (index === 0) await firstPage;
      return new Response(bodies[index]);
    });
    vi.stubGlobal('fetch', fetch);
    const bytes = new Uint8Array(records.flatMap((record) => [...record]));
    const progress: number[] = [];
    const loading = fetchVerified(
      {
        id: 'fixture-logical',
        url: '',
        encoding: 'identity',
        bytes: bytes.length,
        sha256: assetDigest(bytes),
        segments: [
          [0, 0, 1],
          [1, 0, 1],
        ],
      },
      'https://fixture/manifest.json',
      ({ loaded }) => progress.push(loaded),
      undefined,
      { recordPages },
    );
    try {
      await vi.waitFor(() => expect(progress.at(-1)).toBe(bodies[1]!.length));
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      releaseFirst();
    }
    await expect(loading).resolves.toEqual(bytes);
    expect(progress).toEqual(progress.toSorted((left, right) => left - right));
    expect(progress.at(-1)).toBe(bodies[0]!.length + bodies[1]!.length);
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
