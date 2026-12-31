import type { PostHog } from 'posthog-js';
import { reportingConfig, type ReportingConfig } from './deployment';
import { pathWithoutTopic } from './topics/topicGroups';

const EVENT_NAMES = [
  'feedback_prompt_shown',
  'feedback_form_opened',
  'feedback_dismissed',
  '$pageview',
  'pwa_installed',
  'shell_auto_reload',
  'dataset_loaded',
  'dataset_load_failed',
  'dataset_version_changed',
  'versions_opened',
  'renewal_notice_shown',
  'offline_download_finished',
  'offline_download_removed',
  'recipes_load_failed',
  'recipe_filter_search',
  'recipe_search_completed',
  'chain_search_completed',
  'chain_more_requested',
  'chain_more_stopped',
  'chain_route_viewed',
  'chain_example_opened',
  'chain_source_selected',
  'chain_machine_switched',
  'chain_ingredient_followed',
  'questbook_loaded',
  'questbook_load_failed',
  'quest_version_changed',
  'quest_map_fullscreen',
  'quest_located',
  'quest_chapter_viewed',
  'quest_viewed',
  'quest_search',
  'quest_link_opened',
  'quest_touch_preview',
  'quest_secrets_toggled',
  'special_viewed',
  'recipe_tab_opened',
  'machine_list_opened',
  'multiblock_used',
  'multiblock_failed',
  'guide_step_viewed',
  'guide_finished',
  'item_touch_interaction',
  'item_action_selected',
  'catalog_search',
  'catalog_layout_changed',
  'catalog_sort_changed',
  'catalog_filter_changed',
  'search_help_opened',
  'item_viewed',
  'version_comparison_opened',
  'version_comparison_finished',
  'finder_ingredient_added',
  'finder_machine_selected',
  'finder_choice_picked',
  'finder_search_failed',
  'data_export_clicked',
  'data_export_completed',
  'data_export_failed',
] as const;
type EventName = (typeof EVENT_NAMES)[number];
const EVENTS: ReadonlySet<string> = new Set(EVENT_NAMES);
const MAX_PENDING_EVENTS = 50;
const MAX_SEARCH_LENGTH = 120;
type Properties = Record<string, string | number | boolean>;
interface Capture {
  name: EventName;
  properties: Properties;
  timestamp: Date;
}
class DocumentAnalytics {
  readonly id = crypto.randomUUID();
  client?: Pick<PostHog, 'capture'>;
  scheduled = false;
  failed = false;
  watchingInstalls = false;
  pending: Capture[] = [];
}
function documentAnalytics(): DocumentAnalytics {
  const owner = window as Window & { __gtnhAnalytics?: DocumentAnalytics };
  return (owner.__gtnhAnalytics ??= new DocumentAnalytics());
}

export function analyticsSearch(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, MAX_SEARCH_LENGTH);
}

/** One reporter per search surface; cleanup cancels pending captures on edits or unmount. */
export function createSearchReporter(
  event: 'catalog_search' | 'quest_search' | 'recipe_filter_search',
) {
  let reported = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (value: string, scope: string, properties: Properties, ready = true) => {
    clearTimeout(timer);
    const query = analyticsSearch(value);
    if (!query) reported = '';
    const key = JSON.stringify([scope, query]);
    if (query && ready && reported !== key) {
      timer = setTimeout(() => {
        reported = key;
        trackEvent(event, { ...properties, query });
      }, 1500);
    }
    return () => clearTimeout(timer);
  };
}

/** The deployment's reporting settings when this visit may be measured. */
function analyticsConfig(): ReportingConfig | undefined {
  if (
    typeof navigator === 'undefined' ||
    navigator.doNotTrack === '1' ||
    (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl
  )
    return;
  return reportingConfig();
}

function enabled(): boolean {
  return analyticsConfig() !== undefined;
}

function inInstalledApp(): boolean {
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    (typeof window !== 'undefined' &&
      (window.matchMedia?.(
        '(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)',
      ).matches ??
        false))
  );
}

/** Keep navigation categories, never searches, exact item/NBT IDs, topics, or URL fragments. */
export function analyticsUrl(value: string): string {
  try {
    const url = new URL(value);
    const params = new URLSearchParams();
    if (url.searchParams.get('page') === 'quests') params.set('page', 'quests');
    else if (url.searchParams.get('page') === 'finder') {
      params.set('page', 'finder');
      if (url.searchParams.get('finder-mode') === 'chain') params.set('finder-mode', 'chain');
    } else if (['recipes', 'usages'].includes(url.searchParams.get('view') ?? '')) {
      params.set('view', url.searchParams.get('view')!);
    }
    url.pathname = pathWithoutTopic(url.pathname);
    url.search = params.toString();
    url.hash = '';
    return url.href;
  } catch {
    return '';
  }
}

function send(state: DocumentAnalytics, event: Capture) {
  try {
    state.client?.capture(event.name, event.properties, { timestamp: event.timestamp });
  } catch {
    /* Analytics must never affect browsing. */
  }
}

function sanitizeUrlProperties(properties: Record<string, unknown>) {
  properties.$current_url = analyticsUrl(String(properties.$current_url ?? location.href));
  for (const key of Object.keys(properties)) {
    const value = properties[key];
    if (typeof value !== 'string') continue;
    if (key.endsWith('pathname')) properties[key] = pathWithoutTopic(value);
    const referrer = key.endsWith('referrer');
    if (!key.toLowerCase().includes('url') && !referrer) continue;
    if (referrer && value === '$direct') continue;
    try {
      properties[key] = referrer ? new URL(value).origin : analyticsUrl(value);
    } catch {
      properties[key] = '';
    }
  }
  delete properties.$set;
  delete properties.$set_once;
}

const FALLBACK_VISIT_KEY = 'gtnh-fallback-visit';

/** A visit can open several documents, such as the glossary, a topic and the app. */
function claimFallbackVisit(): boolean {
  try {
    if (sessionStorage.getItem(FALLBACK_VISIT_KEY)) return false;
    sessionStorage.setItem(FALLBACK_VISIT_KEY, '1');
  } catch {
    /* Without storage, each document counts. */
  }
  return true;
}

async function canReachPostHog({ host, workerUrl: worker }: ReportingConfig): Promise<boolean> {
  const offline = () => navigator.onLine === false;
  if (!worker || offline()) return true;
  const signal = AbortSignal.timeout(3000);
  try {
    // Probe the SDK's ingestion URL without sending any event or browser identifiers.
    // An opaque response, even an HTTP error, means the browser reached the host.
    await fetch(host + '/e/', {
      method: 'HEAD',
      mode: 'no-cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal,
    });
    return true;
  } catch {
    if (signal.aborted || !enabled() || offline()) return true;
    if (claimFallbackVisit())
      void fetch(new URL('/visit', worker), {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        keepalive: true,
      }).catch(() => {});
    return false;
  }
}

export function initializeAnalytics() {
  const config = analyticsConfig();
  if (!config) return;
  const state = documentAnalytics();
  if (state.scheduled || state.failed) return;
  state.scheduled = true;
  if (!state.watchingInstalls && typeof window !== 'undefined') {
    state.watchingInstalls = true;
    window.addEventListener('appinstalled', () => trackEvent('pwa_installed'), { once: true });
  }
  const start = () => {
    if (!enabled()) {
      state.pending.length = 0;
      state.scheduled = false;
      return;
    }
    void canReachPostHog(config)
      .then((reachable) => {
        if (!reachable) {
          state.failed = true;
          state.pending.length = 0;
          return;
        }
        return import('posthog-js/dist/module.slim');
      })
      .then((module) => {
        if (!module) return;
        const posthog = module.default;
        if (!enabled()) {
          state.pending.length = 0;
          state.scheduled = false;
          return;
        }
        posthog.init(config.token, {
          api_host: config.host,
          ui_host: /^https:\/\/(us|eu)\.i\.posthog\.com$/.test(config.host)
            ? config.host.replace('.i.', '.')
            : undefined,
          defaults: '2026-08-30',
          autocapture: false,
          rageclick: false,
          capture_dead_clicks: false,
          capture_heatmaps: false,
          capture_performance: false,
          capture_pageview: false,
          capture_pageleave: false,
          capture_exceptions: false,
          disable_session_recording: true,
          disable_surveys: true,
          disable_external_dependency_loading: true,
          advanced_disable_flags: true,
          person_profiles: 'never',
          persistence: 'localStorage',
          respect_dnt: true,
          before_send: (event) => {
            if (!enabled() || !event || !EVENTS.has(event.event)) return null;
            sanitizeUrlProperties(event.properties);
            return event;
          },
          loaded: (instance) => {
            state.client = instance;
            if (!enabled()) {
              state.pending.length = 0;
              return;
            }
            for (const event of state.pending.splice(0)) send(state, event);
          },
        });
      })
      .catch(() => {
        state.failed = true;
        state.pending.length = 0;
      });
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(start, { timeout: 2000 });
  else setTimeout(start, 0);
}

const interactionListeners = new Set<(name: EventName) => void>();

export function observeAnalyticsInteractions(listener: (name: EventName) => void) {
  interactionListeners.add(listener);
  return () => {
    interactionListeners.delete(listener);
  };
}

const shownGuides: string[] = [];

/** Marks events while a guide leads the visitor, as they didn't find the way themselves. */
export function markGuide(guide: string) {
  shownGuides.push(guide);
  return () => {
    shownGuides.splice(shownGuides.indexOf(guide), 1);
  };
}

/** For what ends after the guide that began it. Goes into the properties of its event. */
export function currentGuide(): Properties {
  return shownGuides[0] ? { guide: shownGuides[0] } : {};
}

export function trackEvent(name: EventName, properties: Properties = {}) {
  for (const listener of interactionListeners) listener(name);
  if (!enabled()) return;
  const state = documentAnalytics();
  if (state.failed) return;
  const clean = Object.fromEntries(
    Object.entries(properties).filter(
      ([, value]) => typeof value !== 'number' || Number.isFinite(value),
    ),
  );
  const event = {
    name,
    timestamp: new Date(),
    properties: {
      document_id: state.id,
      shell_revision: typeof __SHELL_REVISION__ === 'string' ? __SHELL_REVISION__ : 'unknown',
      ...currentGuide(),
      ...clean,
      is_pwa: inInstalledApp(),
      $current_url: analyticsUrl(location.href),
    },
  };
  if (state.client) send(state, event);
  else {
    if (state.pending.length >= MAX_PENDING_EVENTS) {
      // The document can produce only one install confirmation. Keep it through slow SDK startup.
      const oldest = state.pending.findIndex((capture) => capture.name !== 'pwa_installed');
      if (oldest < 0) return;
      state.pending.splice(oldest, 1);
    }
    state.pending.push(event);
    initializeAnalytics();
  }
}
