import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatasetRepository } from '../src/lib/dataset/dataset';

const mocks = vi.hoisted(() => ({ load: vi.fn(), rollout: vi.fn(), clear: vi.fn() }));
vi.mock('../src/lib/dataset/dataset', () => ({
  DatasetRepository: { load: mocks.load, startupRollout: mocks.rollout },
}));
vi.mock('../src/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('../src/lib/items/iconCache', () => ({ clearIconSheetCache: mocks.clear }));
const { DatasetSession } = await import('../src/lib/dataset/datasetSession.svelte');

function dataset(datasetId: string) {
  return {
    datasetId,
    gtnhVersion: datasetId,
    entries: [{ id: 'i:stone', icon: { sha256: datasetId } }],
    activate: vi.fn().mockResolvedValue(undefined),
    acknowledgeRollout: vi.fn().mockResolvedValue(undefined),
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => ([resolve, reject] = [yes, no]));
  return { promise, resolve, reject };
}
const applied: string[] = [];
const session = () =>
  new DatasetSession({
    prepare: async (loaded: DatasetRepository) => () => void applied.push(loaded.datasetId),
    loaded: async () => undefined,
  });

beforeEach(() => {
  vi.clearAllMocks();
  applied.length = 0;
  vi.stubGlobal('location', new URL('https://example.com/'));
  mocks.rollout.mockResolvedValue(undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('dataset session', () => {
  it('lets the last of two overlapping loads win, whichever finishes last', async () => {
    const [startup, chosen] = [deferred<unknown>(), deferred<unknown>()];
    mocks.load.mockReturnValueOnce(startup.promise).mockReturnValueOnce(chosen.promise);
    const current = session();
    const first = current.load();
    const second = current.load('chosen', true, 'chosen');
    const slow = dataset('startup');
    chosen.resolve(dataset('chosen'));
    expect(await second).toBe(true);
    mocks.load.mock.calls[0]![1]({ percent: 40, stage: 'Late', gtnhVersion: 'startup' });
    startup.resolve(slow);
    expect(await first).toBe(false);
    expect(current.repository?.datasetId).toBe('chosen');
    expect(current.version).toBe('chosen');
    expect(slow.activate).not.toHaveBeenCalled();
    expect(applied).toEqual(['chosen']);
  });

  it('knows how much a version holds before it is ready', async () => {
    const [first, second] = [deferred<unknown>(), deferred<unknown>()];
    mocks.load.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const current = session();
    const loading = current.load();
    expect(current.totals).toBeUndefined();
    const totals = { searchableEntries: 3, recipes: 2 };
    mocks.load.mock.calls[0]![1]({ percent: 12, stage: 'Opening', totals });
    expect(current.totals).toEqual(totals);
    first.resolve(dataset('first'));
    await loading;
    expect(current.totals).toEqual(totals);
    const next = current.load('second');
    expect(current.totals).toBeUndefined();
    second.resolve(dataset('second'));
    await next;
  });

  it('ignores the failure of a load that another one replaced', async () => {
    const startup = deferred<unknown>();
    mocks.load.mockReturnValueOnce(startup.promise).mockResolvedValueOnce(dataset('chosen'));
    const current = session();
    const first = current.load();
    await current.load('chosen');
    startup.reject(new Error('offline'));
    expect(await first).toBe(false);
    expect(current.status).toBe('ready');
    expect(current.error).toBe('');
  });

  it('repeats a failed load with the same request', async () => {
    mocks.load.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(dataset('wanted'));
    const current = session();
    expect(await current.load('wanted', true, '2.9.3')).toBe(false);
    expect(current.status).toBe('error');
    expect(current.version).toBe('2.9.3');
    expect(await current.retry()).toBe(true);
    expect(mocks.load.mock.calls.map(([id]) => id)).toEqual(['wanted', 'wanted']);
  });

  it('tries again by itself only after a failure of the connection', async () => {
    mocks.load
      .mockRejectedValueOnce(new Error('page-7: integrity check failed'))
      .mockRejectedValueOnce(new TypeError('Error in input stream'))
      .mockResolvedValueOnce(dataset('wanted'));
    const current = session();
    await current.load('wanted');
    current.reconnect();
    expect(mocks.load).toHaveBeenCalledTimes(1);
    await current.retry();
    expect(current.status).toBe('error');
    current.reconnect();
    // It is loading already.
    current.reconnect();
    await vi.waitFor(() => expect(current.status).toBe('ready'));
    current.reconnect();
    expect(mocks.load.mock.calls.map(([id]) => id)).toEqual(['wanted', 'wanted', 'wanted']);
  });

  it('does not take a retry after a failed start for a choice of version', async () => {
    const decision = deferred<unknown>();
    mocks.rollout.mockReturnValue(decision.promise);
    const loaded = dataset('old');
    mocks.load.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(loaded);
    const current = session();
    const started = current.start(() => false);
    await vi.waitFor(() => expect(current.status).toBe('error'));
    await current.retry();
    decision.resolve({ datasetId: 'new', gtnhVersion: 'new', rolloutEpoch: 11 });
    await started;
    expect(current.repository?.datasetId).toBe('old');
    expect(loaded.acknowledgeRollout).not.toHaveBeenCalled();
  });

  it('follows a rollout after startup, but not over a version the visitor chose', async () => {
    const decision = { datasetId: 'new', gtnhVersion: 'new', rolloutEpoch: 11 };
    mocks.rollout.mockResolvedValue(decision);
    mocks.load.mockResolvedValueOnce(dataset('old')).mockResolvedValueOnce(dataset('new'));
    const returning = session();
    await returning.start(() => false);
    expect(returning.repository?.datasetId).toBe('new');

    const startup = deferred<unknown>();
    const chosen = dataset('chosen');
    mocks.load.mockReset();
    mocks.load.mockReturnValueOnce(startup.promise).mockResolvedValueOnce(chosen);
    const choosing = session();
    const started = choosing.start(() => false);
    await choosing.load('chosen', true);
    startup.resolve(dataset('old'));
    await started;
    expect(choosing.repository?.datasetId).toBe('chosen');
    expect(chosen.acknowledgeRollout).toHaveBeenCalledWith(11);
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });
});
