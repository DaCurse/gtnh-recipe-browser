import { trackEvent } from '../analytics';
import { topicPage } from '../topics/topicPage';

const AUTO_RELOAD_KEY = 'gtnh-shell-auto-reload';

/**
 * Allow one automatic reload per tab away from a given shell revision. A genuine update
 * loads a different revision, which may later reload once for the next update. A controller
 * change that keeps arriving under the same revision would otherwise reload forever.
 */
function claimAutoReload(): boolean {
  try {
    if (sessionStorage.getItem(AUTO_RELOAD_KEY) === __SHELL_REVISION__) return false;
    sessionStorage.setItem(AUTO_RELOAD_KEY, __SHELL_REVISION__);
    return true;
  } catch {
    // Without storage the guard cannot work; the next visit picks up the update instead.
    return false;
  }
}

/**
 * Topic pages come from the network, so they can be newer than the worker that a visitor has.
 * The page then already is what its new worker brings.
 */
async function isCurrent(worker: ServiceWorker): Promise<boolean> {
  try {
    const response = await fetch(worker.scriptURL, { cache: 'no-cache' });
    return (await response.text()).includes(__SHELL_REVISION__);
  } catch {
    return false;
  }
}

/** Register before dataset startup; an unreachable update server cannot block browsing. */
export async function initializeShellUpdate(
  onUpdating: () => void,
  timeoutMs = 150,
): Promise<void> {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  const workers = navigator.serviceWorker;
  let reloading = false;
  let previousController = workers.controller;
  const announce = (worker: ServiceWorker | null) => {
    if (!worker || worker.state === 'redundant') return;
    try {
      worker.postMessage({ type: 'GTNH_SHELL_READY', revision: __SHELL_REVISION__ });
    } catch {
      // A worker can become redundant between inspection and announcement.
    }
  };
  announce(previousController);
  const reload = () => {
    if (reloading) return;
    reloading = true;
    if (!claimAutoReload()) {
      trackEvent('shell_auto_reload', { outcome: 'suppressed' });
      return;
    }
    trackEvent('shell_auto_reload', { outcome: 'reloaded' });
    onUpdating();
    // Leave the status visible long enough to explain the automatic refresh.
    window.setTimeout(() => location.reload(), 1200);
  };
  workers.addEventListener('message', (event: MessageEvent) => {
    if (event.data?.type === 'GTNH_SHELL_PROBE') {
      event.ports[0]?.postMessage({ type: 'GTNH_SHELL_READY', revision: __SHELL_REVISION__ });
    }
  });
  workers.addEventListener('controllerchange', () => {
    const controller = workers.controller;
    if (!controller) return;
    if (previousController && controller !== previousController) {
      if (topicPage) void isCurrent(controller).then((current) => current || reload());
      else reload();
    }
    previousController = controller;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const update = async () => {
    const registration = await workers.register(new URL('sw.js', document.baseURI), {
      updateViaCache: 'none',
    });
    if (!registration) return;
    // Announce before catalog work can occupy the main thread. A freshly installed
    // worker must not mistake a busy current shell for an unresponsive legacy client.
    const announceRegistration = () => {
      announce(registration.installing);
      announce(registration.waiting);
      announce(registration.active);
    };
    announceRegistration();
    registration.addEventListener('updatefound', announceRegistration);
    const activate = async (worker: ServiceWorker) => {
      announce(worker);
      worker.postMessage({ type: 'SKIP_WAITING' });
      if (worker.state === 'activated' || worker.state === 'redundant') return;
      await new Promise<void>((resolve) => {
        worker.addEventListener('statechange', () => {
          if (worker.state === 'activated' || worker.state === 'redundant') resolve();
        });
      });
    };
    if (registration.waiting) await activate(registration.waiting);
    await registration.update();
    announceRegistration();
    if (registration.installing) await activate(registration.installing);
    if (registration.waiting) await activate(registration.waiting);
  };
  const updated = update().catch((error: unknown) =>
    console.warn('Service worker update unavailable', error),
  );
  // Without a worker in control, the page came from the network and is already current.
  if (!previousController) return;
  await Promise.race([
    updated,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    }),
  ]);
  clearTimeout(timer);
}
