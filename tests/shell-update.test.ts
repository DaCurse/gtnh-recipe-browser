import { afterEach, describe, expect, it, vi } from 'vitest';
import { initializeShellUpdate } from '../src/lib/shell/shellUpdate';

const visit = vi.hoisted(() => ({ topicPage: undefined as object | undefined }));
vi.mock('../src/lib/topics/topicPage', () => ({
  get topicPage() {
    return visit.topicPage;
  },
}));

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  visit.topicPage = undefined;
  vi.useRealTimers();
});

describe('shell update before startup', () => {
  function setup(register: () => Promise<unknown>, controlled = true) {
    vi.stubEnv('PROD', true);
    vi.stubGlobal('__SHELL_REVISION__', 'test-shell');
    const events = new EventTarget();
    const workers = Object.assign(events, {
      controller: controlled ? { postMessage: vi.fn(), state: 'activated' } : null,
      register: vi.fn(register),
    });
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('navigator', { serviceWorker: workers });
    vi.stubGlobal('document', { baseURI: 'https://example.test/app/' });
    vi.stubGlobal('location', { reload: vi.fn() });
    vi.stubGlobal('sessionStorage', memoryStorage());
    return workers;
  }

  it('bounds an unreachable server and lets startup proceed', async () => {
    vi.useFakeTimers();
    const workers = setup(() => new Promise(() => {}));
    const startup = initializeShellUpdate(vi.fn());
    await vi.advanceTimersByTimeAsync(150);
    await startup;
    expect(workers.controller?.postMessage).toHaveBeenCalledWith({
      type: 'GTNH_SHELL_READY',
      revision: 'test-shell',
    });
    expect(workers.register).toHaveBeenCalledWith(new URL('https://example.test/app/sw.js'), {
      updateViaCache: 'none',
    });
  });

  it('starts a first visit without waiting for the worker', async () => {
    const workers = setup(() => new Promise(() => {}), false);
    await initializeShellUpdate(vi.fn(), 2 ** 30);
    expect(workers.register).toHaveBeenCalledOnce();
  });

  it('allows startup after failed worker installation', async () => {
    setup(() => Promise.reject(new Error('offline')));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await initializeShellUpdate(vi.fn());
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('announces an update before reloading once for a replacement controller', async () => {
    vi.useFakeTimers();
    const announceUpdate = vi.fn();
    const workers = setup(async () => ({ update: async () => {}, addEventListener: vi.fn() }));
    await initializeShellUpdate(announceUpdate);
    workers.controller = null;
    workers.dispatchEvent(new Event('controllerchange'));
    expect(announceUpdate).not.toHaveBeenCalled();
    workers.controller = { postMessage: vi.fn(), state: 'activated' };
    workers.dispatchEvent(new Event('controllerchange'));
    workers.dispatchEvent(new Event('controllerchange'));
    expect(announceUpdate).toHaveBeenCalledOnce();
    expect(location.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1200);
    expect(location.reload).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'stays when it is as new as the worker',
      "importScripts('sw-takeover.js?revision=test-shell')",
      0,
    ],
    ['reloads when the worker is newer', "importScripts('sw-takeover.js?revision=next')", 1],
  ])('a topic page %s', async (_, script, reloads) => {
    vi.useFakeTimers();
    visit.topicPage = {};
    const workers = setup(async () => ({ update: async () => {}, addEventListener: vi.fn() }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(script)),
    );
    await initializeShellUpdate(vi.fn());
    workers.controller = { postMessage: vi.fn(), state: 'activated' };
    workers.dispatchEvent(new Event('controllerchange'));
    await vi.runAllTimersAsync();
    expect(location.reload).toHaveBeenCalledTimes(reloads);
  });

  it('keeps the first visit uninterrupted when the worker takes control', async () => {
    vi.useFakeTimers();
    const announceUpdate = vi.fn();
    const workers = setup(async () => null, false);
    await initializeShellUpdate(announceUpdate);
    workers.controller = { postMessage: vi.fn(), state: 'activated' };
    workers.dispatchEvent(new Event('controllerchange'));
    await vi.runAllTimersAsync();
    expect(announceUpdate).not.toHaveBeenCalled();
    expect(location.reload).not.toHaveBeenCalled();

    workers.controller = { postMessage: vi.fn(), state: 'activated' };
    workers.dispatchEvent(new Event('controllerchange'));
    expect(announceUpdate).toHaveBeenCalledOnce();
    await vi.runAllTimersAsync();
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it('suppresses a second automatic reload from the same shell revision', async () => {
    vi.useFakeTimers();
    const announceUpdate = vi.fn();
    const workers = setup(async () => ({ update: async () => {}, addEventListener: vi.fn() }));
    sessionStorage.setItem('gtnh-shell-auto-reload', 'test-shell');
    await initializeShellUpdate(announceUpdate);
    workers.controller = { postMessage: vi.fn(), state: 'activated' };
    workers.dispatchEvent(new Event('controllerchange'));
    await vi.runAllTimersAsync();
    expect(announceUpdate).not.toHaveBeenCalled();
    expect(location.reload).not.toHaveBeenCalled();
  });

  it('does not reload automatically when session storage is unavailable', async () => {
    vi.useFakeTimers();
    const workers = setup(async () => ({ update: async () => {}, addEventListener: vi.fn() }));
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
    });
    await initializeShellUpdate(vi.fn());
    workers.controller = { postMessage: vi.fn(), state: 'activated' };
    workers.dispatchEvent(new Event('controllerchange'));
    await vi.runAllTimersAsync();
    expect(location.reload).not.toHaveBeenCalled();
  });
});
