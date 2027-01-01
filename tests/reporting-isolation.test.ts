import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Every path that can reach PostHog must stay silent unless the build was configured for the
// deployment it runs on. These cases load the real modules under each deployment and record
// every network request, SDK initialisation and capture.
const sdk = vi.hoisted(() => ({ capture: vi.fn(), init: vi.fn() }));
vi.mock('posthog-js/dist/module.slim', () => ({ default: sdk }));

const OFFICIAL = 'https://dacurse.github.io/gtnh-recipe-browser/';
const OFFICIAL_TOKEN = 'phc_official';
const FORK = 'https://someone.github.io/gtnh-recipe-browser/';

interface Deployment {
  production: boolean;
  location: string;
  env?: Record<string, string>;
}

function storage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, String(value)),
    removeItem: (key) => void values.delete(key),
    clear: () => values.clear(),
  };
}

let requests: string[];

function deploy({ production, location, env = {} }: Deployment) {
  vi.stubEnv('PROD', production);
  vi.stubEnv('DEV', !production);
  for (const name of [
    'VITE_POSTHOG_TOKEN',
    'VITE_POSTHOG_HOST',
    'VITE_SITE_URL',
    'VITE_FEEDBACK_WORKER_URL',
  ])
    vi.stubEnv(name, env[name] ?? '');
  vi.stubGlobal('location', new URL(location));
}

/** Drive analytics, direct and queued feedback, then report what left the page. */
async function exercise() {
  const analytics = await import('../src/lib/analytics');
  const { createSubmission, sendSubmission } = await import('../src/lib/feedback/submission');
  const outbox = await import('../src/lib/feedback/outbox');
  const { feedbackAvailable } = await import('../src/lib/deployment');

  analytics.initializeAnalytics();
  // The script of the glossary, which has no app.
  await import('../src/glossary');
  analytics.trackEvent('$pageview');
  analytics.trackEvent('feedback_form_opened', { source: 'manual' });
  const direct = await sendSubmission(createSubmission('Direct', 'manual', 'Idea'), 1).then(
    () => 'sent',
    () => 'refused',
  );
  const stop = outbox.startFeedbackDelivery();
  const queued = await outbox.queueFeedback(createSubmission('Queued', 'automatic'));
  await vi.runAllTimersAsync();
  await vi.dynamicImportSettled();
  stop();
  return { direct, queued, feedbackAvailable: feedbackAvailable() };
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers();
  requests = [];
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('navigator', { doNotTrack: null, onLine: true });
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('document', {
    referrer: '',
    baseURI: OFFICIAL,
    querySelector: () => null,
  });
  vi.stubGlobal('requestIdleCallback', undefined);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      requests.push(`${init?.method ?? 'GET'} ${String(input)}`);
      // Direct capture sends a batch; the worker receives one submission.
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        batch?: { uuid: string }[];
        uuid?: string;
      };
      const results = Object.fromEntries(
        (body.batch ?? (body.uuid ? [{ uuid: body.uuid }] : [])).map(({ uuid }) => [
          uuid,
          { result: 'ok' },
        ]),
      );
      return Response.json({ results });
    }),
  );
  sdk.init.mockImplementation((_token, config) => config.loaded(sdk));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('reporting isolation', () => {
  it('keeps deployment tokens out of the application source', () => {
    const sources = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((file) =>
      /\.(ts|svelte|js)$/.test(file),
    );
    expect(sources.length).toBeGreaterThan(0);
    for (const file of sources)
      expect(readFileSync(`src/${file}`, 'utf8'), file).not.toMatch(/phc_[A-Za-z0-9]{8,}/);
  });

  it('reports analytics and feedback for the configured official deployment', async () => {
    deploy({
      production: true,
      location: OFFICIAL + '?page=items',
      env: { VITE_POSTHOG_TOKEN: OFFICIAL_TOKEN, VITE_SITE_URL: OFFICIAL },
    });
    const result = await exercise();
    expect(result).toEqual({ direct: 'sent', queued: true, feedbackAvailable: true });
    expect(sdk.init).toHaveBeenCalledWith(
      OFFICIAL_TOKEN,
      expect.objectContaining({ api_host: 'https://us.i.posthog.com' }),
    );
    expect(sdk.capture).toHaveBeenCalledWith('$pageview', expect.anything(), expect.anything());
    expect(sdk.capture).toHaveBeenCalledWith(
      '$pageview',
      expect.objectContaining({ screen: 'removed_topic' }),
      expect.anything(),
    );
    expect(requests).toEqual([
      'POST https://us.i.posthog.com/i/v1/analytics/events',
      'POST https://us.i.posthog.com/i/v1/analytics/events',
    ]);
    const authorization = vi
      .mocked(fetch)
      .mock.calls.map(([, init]) => new Headers(init?.headers).get('Authorization'));
    expect(authorization).toEqual([`Bearer ${OFFICIAL_TOKEN}`, `Bearer ${OFFICIAL_TOKEN}`]);
  });

  it('routes feedback through the configured worker without exposing the token', async () => {
    deploy({
      production: true,
      location: OFFICIAL,
      env: {
        VITE_POSTHOG_TOKEN: OFFICIAL_TOKEN,
        VITE_SITE_URL: OFFICIAL,
        VITE_FEEDBACK_WORKER_URL: 'https://feedback.example/',
      },
    });
    const result = await exercise();
    expect(result.direct).toBe('sent');
    expect(requests).toContain('OPTIONS https://us.i.posthog.com/e/');
    expect(requests.filter((request) => request.startsWith('POST'))).toEqual([
      'POST https://feedback.example/feedback',
      'POST https://feedback.example/feedback',
    ]);
  });

  it.each([
    ['an unconfigured fork', { production: true, location: FORK }],
    [
      'an official build copied to another site',
      {
        production: true,
        location: FORK,
        env: { VITE_POSTHOG_TOKEN: OFFICIAL_TOKEN, VITE_SITE_URL: OFFICIAL },
      },
    ],
    [
      'another project on the official origin',
      {
        production: true,
        location: 'https://dacurse.github.io/gtnh-recipe-browser-fork/',
        env: { VITE_POSTHOG_TOKEN: OFFICIAL_TOKEN, VITE_SITE_URL: OFFICIAL },
      },
    ],
    [
      'a fork that names only a feedback worker',
      {
        production: true,
        location: FORK,
        env: { VITE_FEEDBACK_WORKER_URL: 'https://gtnh-feedback.dacurse.workers.dev' },
      },
    ],
  ] satisfies [string, Deployment][])(
    'sends nothing and hides feedback on %s',
    async (_name, deployment) => {
      deploy(deployment);
      const result = await exercise();
      expect(result).toEqual({ direct: 'refused', queued: true, feedbackAvailable: false });
      expect(requests).toEqual([]);
      expect(sdk.init).not.toHaveBeenCalled();
      expect(sdk.capture).not.toHaveBeenCalled();
      // Queued entries stay on the device rather than being delivered anywhere.
      expect(localStorage.length).toBeGreaterThan(0);
    },
  );

  it('sends nothing during local development, even with official settings in .env', async () => {
    deploy({
      production: false,
      location: 'http://localhost:5173/',
      env: { VITE_POSTHOG_TOKEN: OFFICIAL_TOKEN, VITE_SITE_URL: OFFICIAL },
    });
    const result = await exercise();
    // The form stays reachable for UI work, but nothing is delivered.
    expect(result).toEqual({ direct: 'refused', queued: true, feedbackAvailable: true });
    expect(requests).toEqual([]);
    expect(sdk.init).not.toHaveBeenCalled();
  });

  it('lets a fork report into its own project without source changes', async () => {
    deploy({
      production: true,
      location: FORK + '?page=quests',
      env: {
        VITE_POSTHOG_TOKEN: 'phc_fork',
        VITE_POSTHOG_HOST: 'https://eu.i.posthog.com',
        VITE_SITE_URL: FORK,
      },
    });
    const result = await exercise();
    expect(result).toEqual({ direct: 'sent', queued: true, feedbackAvailable: true });
    expect(sdk.init).toHaveBeenCalledWith(
      'phc_fork',
      expect.objectContaining({
        api_host: 'https://eu.i.posthog.com',
        ui_host: 'https://eu.posthog.com',
      }),
    );
    expect(requests).toEqual([
      'POST https://eu.i.posthog.com/i/v1/analytics/events',
      'POST https://eu.i.posthog.com/i/v1/analytics/events',
    ]);
  });
});
