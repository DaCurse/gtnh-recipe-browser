import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assetDigest } from '../src/lib/dataset/integrity';
import {
  clearIconSheetCache,
  loadIconSheet,
  readyIconSheet,
  type IconSheet,
} from '../src/lib/items/iconCache';
import { getCachedAsset, getDataset, saveDataset } from '../src/lib/dataset/storage';

const decode = vi.fn();

function sheet(...content: number[]): IconSheet & { sha256: string } {
  const bytes = new Uint8Array(content);
  vi.mocked(fetch).mockImplementationOnce(async () => new Response(bytes));
  return {
    url: `https://example.test/${content.join('-')}.webp`,
    bytes: bytes.byteLength,
    sha256: assetDigest(bytes),
    encoding: 'identity',
  };
}

describe('verified icon sheet cache', () => {
  beforeEach(() => {
    decode.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal('fetch', vi.fn());
    vi.stubGlobal(
      'Image',
      class {
        src = '';
        decode = decode;
      },
    );
    vi.spyOn(URL, 'revokeObjectURL');
  });
  afterEach(() => {
    clearIconSheetCache();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shares one download and decode, and offers a sheet only once it can be drawn', async () => {
    let finish!: () => void;
    decode.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    const icon = sheet(1, 1);
    const first = loadIconSheet(icon);
    expect(loadIconSheet({ ...icon })).toBe(first);
    await vi.waitFor(() => expect(decode).toHaveBeenCalled());
    expect(readyIconSheet(icon)).toBeUndefined();
    finish();
    expect(readyIconSheet(icon)).toBeUndefined();
    const url = await first;
    expect(readyIconSheet(icon)).toBe(url);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(decode).toHaveBeenCalledTimes(1);
  });

  it('keeps the sheets two datasets share and releases the others', async () => {
    const [shared, replaced] = [sheet(2, 1), sheet(2, 2)];
    const sharedUrl = await loadIconSheet(shared);
    const replacedUrl = await loadIconSheet(replaced);
    clearIconSheetCache(new Set([shared.sha256]));
    await vi.waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith(replacedUrl));
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(sharedUrl);
    expect(readyIconSheet(shared)).toBe(sharedUrl);
    expect(readyIconSheet(replaced)).toBeUndefined();
  });

  it('does not offer a sheet that was released while it loaded', async () => {
    let finish!: () => void;
    decode.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    const icon = sheet(3, 1);
    const pending = loadIconSheet(icon);
    await vi.waitFor(() => expect(decode).toHaveBeenCalled());
    clearIconSheetCache();
    finish();
    await pending;
    expect(readyIconSheet(icon)).toBeUndefined();
  });

  it('tries again after an image could not be decoded', async () => {
    const icon = sheet(4, 1);
    decode.mockRejectedValueOnce(new Error('Decode failed'));
    await expect(loadIconSheet(icon)).rejects.toThrow('Decode failed');
    expect(readyIconSheet(icon)).toBeUndefined();
    await expect(loadIconSheet(icon)).resolves.toMatch(/^blob:/);
  });

  it('downloads an atlas once, persists it, and records its dataset usage', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const sha256 = assetDigest(bytes);
    const datasetId = 'icon-cache-version';
    await saveDataset({
      datasetId,
      gtnhVersion: 'fixture',
      revision: 'r1',
      displayName: 'Fixture',
      manifestUrl: 'https://example.test/manifest.json',
      status: 'catalog',
      storedBytes: 0,
      totalBytes: bytes.byteLength,
      active: false,
      assetHashes: [],
      updatedAt: Date.now(),
    });
    const fetchMock = vi.fn(
      async () =>
        new Response(bytes, {
          status: 200,
          headers: { 'content-type': 'image/webp' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const icon = {
      id: 'icons-0',
      url: 'https://example.test/icons.webp',
      bytes: bytes.byteLength,
      sha256,
      encoding: 'identity' as const,
      datasetId,
    };

    await loadIconSheet(icon);
    await loadIconSheet(icon);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await getCachedAsset(sha256)).toEqual(bytes);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await getDataset(datasetId))?.assetHashes).toContain(sha256);
  });
});
