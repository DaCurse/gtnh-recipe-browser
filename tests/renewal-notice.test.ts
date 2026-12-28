import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Renewal } from '../src/lib/dataset/renewal';

const mocks = vi.hoisted(() => ({
  versions: vi.fn(),
  assets: vi.fn(),
  load: vi.fn(),
  track: vi.fn(),
}));
vi.mock('../src/lib/dataset/dataset', () => ({
  DatasetRepository: {
    availableVersions: mocks.versions,
    offlineAssets: mocks.assets,
    load: mocks.load,
  },
}));
vi.mock('../src/lib/analytics', () => ({ trackEvent: mocks.track }));
const { DatasetManagerState } = await import('../src/lib/dataset/datasetManagerState.svelte');
const { confirmRenewal, savedRenewal, settleRenewal } = await import('../src/lib/dataset/renewal');
const { cacheMetadata } = await import('../src/lib/dataset/storage');

const save = (renewal: Renewal | undefined) => cacheMetadata('download-renewal', '', renewal);
const browsed: Renewal = { pending: [], notice: { versions: [], storedBytes: 0 } };
const reported = (name: string) => mocks.track.mock.calls.filter(([event]) => event === name);

/** One open page. `look` is what the timer and a return to the page do. */
function openPage() {
  const opened = {
    datasetId: 'open',
    removeLeftovers: vi.fn().mockResolvedValue(undefined),
  };
  const manager = new DatasetManagerState({
    getRepository: () => opened as never,
    loadDataset: async () => true,
  });
  const look = async () => {
    const done = opened.removeLeftovers.mock.calls.length + 1;
    await manager.refreshAvailability();
    await vi.waitFor(() => expect(opened.removeLeftovers).toHaveBeenCalledTimes(done));
    await vi.waitFor(() => expect(manager['renewing']).toBe(false));
  };
  return { manager, look };
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal('navigator', { onLine: true });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  mocks.versions.mockResolvedValue([
    { datasetId: 'new', gtnhVersion: '1.0', revision: '1', packManifestUrl: '' },
  ]);
  mocks.assets.mockResolvedValue([]);
  await save(undefined);
});

describe('the notice about old data', () => {
  it('is shown and reported once while the page looks for new data again and again', async () => {
    await save(browsed);
    const { manager, look } = openPage();
    await look();
    const shown = manager.renewalNotice;
    expect(shown).toMatchObject({ versions: [] });
    for (let turn = 0; turn < 5; turn++) await look();
    expect(manager.renewalNotice).toBe(shown);
    expect(reported('renewal_notice_shown')).toHaveLength(1);
  });

  it('stays closed, and closes in the other tabs', async () => {
    await save(browsed);
    const [here, there] = [openPage(), openPage()];
    await here.look();
    await there.look();
    await here.manager.closeRenewalNotice();
    await here.look();
    expect(here.manager.renewalNotice).toBeUndefined();
    expect(there.manager.renewalNotice).toBeDefined();
    await there.look();
    expect(there.manager.renewalNotice).toBeUndefined();
    expect(reported('renewal_notice_shown')).toHaveLength(2);
  });

  it('is told again when there is something else to tell', async () => {
    await save(browsed);
    const { manager, look } = openPage();
    await look();
    await manager.closeRenewalNotice();
    await save({ pending: [], notice: { versions: ['1.0'], storedBytes: 5, sameFormat: true } });
    await look();
    expect(manager.renewalNotice).toMatchObject({ versions: ['1.0'] });
    expect(reported('renewal_notice_shown')).toHaveLength(2);
  });

  it('stays confirmed when a download is replaced at the same moment', async () => {
    await save({ pending: ['1.0'], notice: { versions: ['1.0'], storedBytes: 5 } });
    await Promise.all([settleRenewal('1.0'), confirmRenewal()]);
    expect(await savedRenewal()).toEqual({ pending: [], notice: undefined });
  });
});

it('reports a replacement that keeps failing once, and goes on trying', async () => {
  await save({ pending: ['1.0'] });
  mocks.load.mockRejectedValue(new TypeError('Failed to fetch'));
  const { look } = openPage();
  for (let turn = 0; turn < 3; turn++) await look();
  expect(mocks.load).toHaveBeenCalledTimes(3);
  expect(reported('offline_download_finished')).toEqual([
    ['offline_download_finished', expect.objectContaining({ outcome: 'failed' })],
  ]);
});
