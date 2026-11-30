import { afterEach, describe, expect, it, vi } from 'vitest';
import { initializeShellUpdate } from '../src/lib/shell/shellUpdate';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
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
});
