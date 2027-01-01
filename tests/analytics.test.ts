import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({ capture: vi.fn(), init: vi.fn() }));
vi.mock('posthog-js/dist/module.slim', () => ({ default: sdk }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.stubEnv('PROD', true);
  vi.stubEnv('VITE_POSTHOG_TOKEN', 'phc_official');
  vi.stubEnv('VITE_SITE_URL', 'https://dacurse.github.io/gtnh-recipe-browser/');
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal(
    'location',
    new URL(
      'https://dacurse.github.io/gtnh-recipe-browser/?page=finder&finder-mode=chain&input=private&search=secret#raw',
    ),
  );
  vi.stubGlobal('navigator', { doNotTrack: null });
  vi.stubGlobal('requestIdleCallback', undefined);
  sdk.init.mockImplementation((_key, config) => config.loaded(sdk));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('focused analytics', () => {
  it('records one property-free visit when the online ingestion probe is blocked', async () => {
    vi.stubEnv('VITE_FEEDBACK_WORKER_URL', 'https://feedback.example');
    const request = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', request);
    const { trackEvent } = await import('../src/lib/analytics');
    trackEvent('$pageview');
    trackEvent('catalog_search', { query: 'private' });
    await vi.runAllTimersAsync();
    trackEvent('$pageview');
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenNthCalledWith(
      1,
      'https://us.i.posthog.com/e/',
      expect.objectContaining({ method: 'OPTIONS', credentials: 'omit' }),
    );
    expect(request).toHaveBeenNthCalledWith(2, new URL('https://feedback.example/visit'), {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      keepalive: true,
    });
    expect(sdk.init).not.toHaveBeenCalled();
  });

  it('counts a blocked visit once across the documents it opens', async () => {
    vi.stubEnv('VITE_FEEDBACK_WORKER_URL', 'https://feedback.example');
    const values = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    });
    const request = vi.fn(async (input: string | URL) => {
      if (String(input).endsWith('/visit')) return new Response(null, { status: 204 });
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', request);
    for (let opened = 0; opened < 3; opened++) {
      vi.resetModules();
      vi.stubGlobal('window', new EventTarget());
      (await import('../src/lib/analytics')).trackEvent('$pageview');
      await vi.runAllTimersAsync();
    }
    const visits = request.mock.calls.filter(([input]) => String(input).endsWith('/visit'));
    expect(visits).toHaveLength(1);
  });

  it('keeps normal event capture when the ingestion host responds', async () => {
    vi.stubEnv('VITE_FEEDBACK_WORKER_URL', 'https://feedback.example');
    const request = vi.fn().mockResolvedValue(new Response(null, { status: 400 }));
    vi.stubGlobal('fetch', request);
    const { trackEvent } = await import('../src/lib/analytics');
    trackEvent('$pageview');
    await vi.runAllTimersAsync();
    await vi.dynamicImportSettled();
    expect(request).toHaveBeenCalledTimes(1);
    expect(sdk.capture).toHaveBeenCalledWith('$pageview', expect.anything(), expect.anything());
  });

  it('captures confirmed PWA installs and records display mode when each event occurs', async () => {
    const browser = new EventTarget();
    let standalone = false;
    const matchMedia = vi.fn((query: string) => ({
      matches: standalone && query.includes('(display-mode: standalone)'),
    }));
    vi.stubGlobal('window', Object.assign(browser, { matchMedia }));
    const { initializeAnalytics, trackEvent } = await import('../src/lib/analytics');
    initializeAnalytics();
    initializeAnalytics();
    browser.dispatchEvent(new Event('appinstalled'));
    vi.resetModules();
    (await import('../src/lib/analytics')).initializeAnalytics();
    browser.dispatchEvent(new Event('appinstalled'));
    standalone = true;
    trackEvent('item_viewed');
    standalone = false;
    vi.stubGlobal('navigator', { standalone: true });
    trackEvent('quest_viewed');
    await vi.runAllTimersAsync();
    await vi.dynamicImportSettled();
    browser.dispatchEvent(new Event('appinstalled'));
    expect(sdk.init).toHaveBeenCalledTimes(1);
    expect(sdk.capture.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['pwa_installed', expect.objectContaining({ is_pwa: false })],
      ['item_viewed', expect.objectContaining({ is_pwa: true })],
      ['quest_viewed', expect.objectContaining({ is_pwa: true })],
    ]);
    vi.stubGlobal('navigator', { doNotTrack: '1' });
    browser.dispatchEvent(new Event('appinstalled'));
    expect(sdk.capture).toHaveBeenCalledTimes(3);
  });

  it('preserves an install and occurrence time through queue overflow and resets on a new document', async () => {
    const { initializeAnalytics, trackEvent } = await import('../src/lib/analytics');
    initializeAnalytics();
    const installedAt = new Date();
    window.dispatchEvent(new Event('appinstalled'));
    vi.setSystemTime(new Date(installedAt.getTime() + 30000));
    for (let index = 0; index < 55; index++) trackEvent('item_viewed', { index });
    await vi.runAllTimersAsync();
    await vi.dynamicImportSettled();
    expect(sdk.capture).toHaveBeenCalledTimes(50);
    const [, first, options] = sdk.capture.mock.calls[0]!;
    expect(options.timestamp).toEqual(installedAt);
    expect(sdk.capture.mock.calls[1]![1].index).toBe(6);
    vi.stubGlobal('window', new EventTarget());
    initializeAnalytics();
    window.dispatchEvent(new Event('appinstalled'));
    await vi.runAllTimersAsync();
    await vi.dynamicImportSettled();
    expect(sdk.capture.mock.calls.at(-1)?.[1].document_id).not.toBe(first.document_id);
    expect(sdk.capture.mock.calls.filter(([name]) => name === 'pwa_installed')).toHaveLength(2);
  });

  it.each(['catalog_search', 'quest_search'] as const)(
    'debounces %s edits, waits for results, deduplicates and cancels on unmount',
    async (event) => {
      const { createSearchReporter, initializeAnalytics } = await import('../src/lib/analytics');
      initializeAnalytics();
      await vi.runAllTimersAsync();
      await vi.dynamicImportSettled();
      const report = createSearchReporter(event);
      report('i', 'catalog', { result_count: 10 });
      await vi.advanceTimersByTimeAsync(700);
      report('iron', 'catalog', { result_count: 4 });
      await vi.advanceTimersByTimeAsync(1499);
      expect(sdk.capture).not.toHaveBeenCalled();
      report('iron', 'catalog', { result_count: 4 }, false);
      await vi.advanceTimersByTimeAsync(2000);
      expect(sdk.capture).not.toHaveBeenCalled();
      report('iron', 'catalog', { result_count: 3 });
      await vi.advanceTimersByTimeAsync(1500);
      expect(sdk.capture).toHaveBeenCalledTimes(1);
      expect(sdk.capture).toHaveBeenLastCalledWith(
        event,
        expect.objectContaining({ query: 'iron', result_count: 3 }),
        expect.anything(),
      );
      report(' IRON ', 'catalog', { result_count: 3 });
      await vi.advanceTimersByTimeAsync(2000);
      expect(sdk.capture).toHaveBeenCalledTimes(1);
      const cancel = report('gold', 'catalog', { result_count: 2 });
      cancel();
      await vi.advanceTimersByTimeAsync(2000);
      expect(sdk.capture).toHaveBeenCalledTimes(1);
      report('', 'catalog', {});
      report('iron', 'catalog', { result_count: 3 });
      await vi.advanceTimersByTimeAsync(1500);
      report('iron', 'finder_input', { result_count: 3 });
      await vi.advanceTimersByTimeAsync(1500);
      expect(sdk.capture).toHaveBeenCalledTimes(3);
    },
  );
  it('removes free text, exact selections, and fragments while keeping the navigation category', async () => {
    const { analyticsUrl, analyticsSearch } = await import('../src/lib/analytics');
    expect(analyticsUrl(location.href)).toBe(
      'https://dacurse.github.io/gtnh-recipe-browser/?page=finder&finder-mode=chain',
    );
    expect(analyticsUrl('https://site.test/?item=nbt&view=usages&recipe-filter=secret')).toBe(
      'https://site.test/?view=usages',
    );
    expect(analyticsUrl('bad-url')).toBe('');
    for (const topic of ['materials/steel/', 'materials/', 'multiblocks/coke-oven/index.html'])
      expect(analyticsUrl(`https://site.test/app/${topic}`), topic).toBe('https://site.test/app/');
    expect(
      analyticsUrl(
        'https://site.test/?page=quests&quest=q0&chapter=q1&quest-search=private&quest-version=2.9.0#raw',
      ),
    ).toBe('https://site.test/?page=quests');
    expect(analyticsSearch('  IRON   Dust  ')).toBe('iron dust');
    expect(analyticsSearch('x'.repeat(200))).toHaveLength(120);
  });
  it('keeps quest titles, chapter context and version readable across book and link events', async () => {
    const { questAnalyticsProperties } = await import('../src/lib/questbook/analytics');
    const { trackEvent } = await import('../src/lib/analytics');
    const quest = {
      id: 'q1',
      name: '§b[bold]Iron Hammer[/bold]',
      secret: false,
      tasks: [],
    } as unknown as import('../src/lib/questbook/types').Quest;
    const repository = {
      version: '2.9.0',
      quests: new Map([[quest.id, quest]]),
      items: new Map(),
      chaptersForQuest: () => [
        { id: 'chapter1', name: '§aStone Age' },
        { id: 'chapter2', name: '[bold]Steam Age[/bold]' },
      ],
    };
    for (const event of ['quest_viewed', 'quest_touch_preview', 'quest_link_opened'] as const) {
      trackEvent(event, questAnalyticsProperties(quest, repository));
    }
    await vi.runAllTimersAsync();
    await vi.dynamicImportSettled();
    for (const [event, properties] of sdk.capture.mock.calls) {
      expect(event).toMatch(/^quest_/);
      expect(properties).toMatchObject({
        quest_id: 'q1',
        quest_name: 'Iron Hammer',
        chapter_id: 'chapter1',
        chapter_name: 'Stone Age',
        quest_version: '2.9.0',
      });
    }
    expect(sdk.capture).toHaveBeenCalledTimes(3);
    expect(questAnalyticsProperties(quest, repository, 'chapter2')).toMatchObject({
      chapter_id: 'chapter2',
      chapter_name: 'Steam Age',
    });
    expect(
      questAnalyticsProperties(quest, { ...repository, chaptersForQuest: () => [] }),
    ).not.toHaveProperty('chapter_name');
  });
  it('captures on the Pages project but excludes other projects on the same origin', async () => {
    const { trackEvent } = await import('../src/lib/analytics');
    vi.stubGlobal('location', new URL('https://dacurse.github.io/other/'));
    trackEvent('$pageview');
    await vi.runAllTimersAsync();
    expect(sdk.init).not.toHaveBeenCalled();
    vi.stubGlobal(
      'location',
      new URL('https://dacurse.github.io/gtnh-recipe-browser/?item=private'),
    );
    trackEvent('$pageview');
    await vi.runAllTimersAsync();
    await vi.dynamicImportSettled();
    expect(sdk.capture).toHaveBeenCalledWith(
      '$pageview',
      expect.objectContaining({
        is_pwa: false,
        $current_url: 'https://dacurse.github.io/gtnh-recipe-browser/',
      }),
      expect.objectContaining({ timestamp: expect.any(Date) }),
    );
  });
  it('queues early completed events and loads the SDK without blocking callers', async () => {
    const { trackEvent } = await import('../src/lib/analytics');
    trackEvent('chain_search_completed', { duration_ms: 123, route_count: 8, invalid: Infinity });
    expect(sdk.init).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    await vi.dynamicImportSettled();
    expect(sdk.init).toHaveBeenCalledOnce();
    expect(sdk.capture).toHaveBeenCalledWith(
      'chain_search_completed',
      expect.objectContaining({
        duration_ms: 123,
        route_count: 8,
        is_pwa: false,
        $current_url:
          'https://dacurse.github.io/gtnh-recipe-browser/?page=finder&finder-mode=chain',
      }),
      expect.objectContaining({ timestamp: expect.any(Date) }),
    );
    const config = sdk.init.mock.calls[0]![1];
    expect(config).toMatchObject({
      api_host: 'https://us.i.posthog.com',
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      disable_session_recording: true,
      capture_dead_clicks: false,
      rageclick: false,
      capture_heatmaps: false,
      capture_performance: false,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
      person_profiles: 'never',
    });
    const event = {
      event: '$pageview',
      properties: {
        $current_url: location.href,
        $session_entry_url: location.href,
        $pathname: '/gtnh-recipe-browser/materials/steel/',
        $referrer: 'https://example.test/private?secret=1',
        $set_once: { raw: 'secret' },
      },
    };
    expect(config.before_send(event).properties).toEqual({
      $current_url: 'https://dacurse.github.io/gtnh-recipe-browser/?page=finder&finder-mode=chain',
      $session_entry_url:
        'https://dacurse.github.io/gtnh-recipe-browser/?page=finder&finder-mode=chain',
      $pathname: '/gtnh-recipe-browser/',
      $referrer: 'https://example.test',
    });
    expect(config.before_send({ event: '$autocapture', properties: {} })).toBeNull();
  });
  it('does not initialize or capture on previews, local development, DNT, or GPC', async () => {
    for (const [url, production, navigator] of [
      ['https://preview.netlify.app/', true, {}],
      ['http://localhost:5173/', true, {}],
      ['https://dacurse.github.io/gtnh-recipe-browser/', false, {}],
      ['https://dacurse.github.io/gtnh-recipe-browser/', true, { doNotTrack: '1' }],
      ['https://dacurse.github.io/gtnh-recipe-browser/', true, { globalPrivacyControl: true }],
    ] as const) {
      vi.stubGlobal('location', new URL(url));
      vi.stubGlobal('navigator', navigator);
      vi.stubEnv('PROD', production);
      const { initializeAnalytics, trackEvent } = await import('../src/lib/analytics');
      initializeAnalytics();
      trackEvent('$pageview');
      await vi.runAllTimersAsync();
      await vi.dynamicImportSettled();
    }
    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.capture).not.toHaveBeenCalled();
  });
  it('delivers the explicitly allowed quest, special-view and touch events', async () => {
    const { trackEvent } = await import('../src/lib/analytics');
    const names = [
      'questbook_loaded',
      'questbook_load_failed',
      'quest_version_changed',
      'quest_chapter_viewed',
      'quest_viewed',
      'quest_search',
      'quest_link_opened',
      'quest_touch_preview',
      'special_viewed',
      'item_touch_interaction',
      'item_action_selected',
    ] as const;
    for (const name of names) trackEvent(name, { result_count: 1 });
    await vi.runAllTimersAsync();
    await vi.dynamicImportSettled();
    const config = sdk.init.mock.calls[0]![1];
    for (const name of names)
      expect(config.before_send({ event: name, properties: {} })?.event).toBe(name);
    expect(sdk.capture.mock.calls.map(([name]) => name)).toEqual(names);
  });

  it('contains SDK initialization failures so browsing stays usable', async () => {
    sdk.init.mockImplementationOnce(() => {
      throw new Error('blocked');
    });
    const { initializeAnalytics, trackEvent } = await import('../src/lib/analytics');
    initializeAnalytics();
    await vi.runAllTimersAsync();
    await vi.dynamicImportSettled();
    expect(() => trackEvent('dataset_loaded', { duration_ms: 1 })).not.toThrow();
    expect(sdk.init).toHaveBeenCalledOnce();
  });

  it('discards queued events when privacy preferences change before idle startup', async () => {
    const { trackEvent } = await import('../src/lib/analytics');
    trackEvent('$pageview');
    vi.stubGlobal('navigator', { globalPrivacyControl: true });
    await vi.runAllTimersAsync();
    await vi.dynamicImportSettled();
    expect(sdk.init).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', { globalPrivacyControl: false });
    trackEvent('dataset_loaded');
    await vi.runAllTimersAsync();
    await vi.dynamicImportSettled();
    expect(sdk.capture.mock.calls.map(([event]) => event)).toEqual(['dataset_loaded']);
  });

  it('does not flush queued events or send buffered events after a privacy opt-out', async () => {
    sdk.init.mockImplementationOnce(() => {});
    const { trackEvent } = await import('../src/lib/analytics');
    trackEvent('$pageview');
    await vi.runAllTimersAsync();
    await vi.dynamicImportSettled();
    const config = sdk.init.mock.calls[0]![1];
    vi.stubGlobal('navigator', { doNotTrack: '1' });
    config.loaded(sdk);
    expect(sdk.capture).not.toHaveBeenCalled();
    expect(config.before_send({ event: '$pageview', properties: {} })).toBeNull();
    vi.stubGlobal('navigator', { doNotTrack: null });
    trackEvent('dataset_loaded');
    expect(sdk.capture.mock.calls.map(([event]) => event)).toEqual(['dataset_loaded']);
  });

  it('contains capture failures after successful SDK initialization', async () => {
    const { initializeAnalytics, trackEvent } = await import('../src/lib/analytics');
    initializeAnalytics();
    await vi.runAllTimersAsync();
    await vi.dynamicImportSettled();
    sdk.capture.mockImplementationOnce(() => {
      throw new Error('Capture blocked');
    });
    expect(() => trackEvent('dataset_loaded')).not.toThrow();
  });
});
