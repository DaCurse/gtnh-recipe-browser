import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest';
import { fetchJsonNetworkFirst, fetchVerified } from '../src/lib/dataset/datasetAssets';
import { assetDigest } from '../src/lib/dataset/integrity';

const manifest = 'https://fixture/manifest.json';
const broken = () => new TypeError('Error in input stream');
let content = 0;

/** A new file each time, so that none is stored already. */
function file() {
  const bytes = new Uint8Array([200, 1, 2, ++content]);
  const asset = {
    id: 'file',
    bytes: bytes.length,
    sha256: assetDigest(bytes),
    encoding: 'identity' as const,
    url: 'file.bin',
  };
  return { bytes, asset };
}

function breaksAfter(bytes: Uint8Array) {
  let sent = false;
  return new Response(
    new ReadableStream({
      pull(controller) {
        if (sent) controller.error(broken());
        else controller.enqueue(bytes);
        sent = true;
      },
    }),
  );
}

/** Lets the pauses between the tries pass until there were this many. */
async function tries(fetch: Mock, count: number) {
  while (fetch.mock.calls.length < count) {
    await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(500);
  }
}

function stubFetch() {
  const fetch = vi.fn<() => Promise<Response>>();
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('downloads a file again that broke off, from its start', async () => {
  const { bytes, asset } = file();
  const fetch = stubFetch()
    .mockResolvedValueOnce(breaksAfter(bytes.subarray(0, 2)))
    .mockRejectedValueOnce(broken())
    .mockResolvedValueOnce(new Response(bytes));
  const progress: number[] = [];
  const loading = fetchVerified(asset, manifest, ({ loaded }) => progress.push(loaded));
  await tries(fetch, 3);
  await expect(loading).resolves.toEqual(bytes);
  expect(progress).toEqual([2, 4]);
});

it('gives up after two more tries', async () => {
  const fetch = stubFetch().mockImplementation(() => Promise.reject(broken()));
  const failed = expect(fetchVerified(file().asset, manifest)).rejects.toThrow('input stream');
  await tries(fetch, 3);
  await failed;
});

it('does not ask again offline, or after an answer that would stay the same', async () => {
  const fetch = stubFetch().mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(fetchVerified(file().asset, manifest)).rejects.toThrow('HTTP 404');
  fetch.mockRejectedValueOnce(broken());
  vi.stubGlobal('navigator', { onLine: false });
  await expect(fetchVerified(file().asset, manifest)).rejects.toThrow('input stream');
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('stops trying when nobody waits for the file anymore', async () => {
  const fetch = stubFetch().mockRejectedValue(broken());
  const controller = new AbortController();
  const cancelled = expect(
    fetchVerified(file().asset, manifest, undefined, controller.signal),
  ).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(console.warn).toHaveBeenCalled(), { interval: 1 });
  controller.abort();
  await cancelled;
  await vi.advanceTimersByTimeAsync(10_000);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('asks again for a list only if no copy of it is saved', async () => {
  const url = 'https://fixture/versions.json';
  const fetch = stubFetch()
    .mockRejectedValueOnce(broken())
    .mockResolvedValueOnce(new Response('{"epoch":3}'));
  const loading = fetchJsonNetworkFirst(url, 'retried', 0);
  await tries(fetch, 2);
  await expect(loading).resolves.toEqual({ url, value: { epoch: 3 } });
  fetch.mockRejectedValue(broken());
  await expect(fetchJsonNetworkFirst(url, 'retried')).resolves.toEqual({
    url,
    value: { epoch: 3 },
  });
  expect(fetch).toHaveBeenCalledTimes(3);
});
