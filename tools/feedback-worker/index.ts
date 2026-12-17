interface RateLimit {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}

interface Env {
  SITE_ORIGIN: string;
  POSTHOG_PROJECT_TOKEN: string;
  /** Optional capture host for projects outside PostHog US Cloud. */
  POSTHOG_HOST?: string;
  FEEDBACK_LIMIT: RateLimit;
  VISIT_LIMIT: RateLimit;
}

const defaultCaptureHost = 'https://us.i.posthog.com';
const userAgent = 'GTNHRecipeBrowserWorker/1.0';
const categories = new Set(['General', 'Bug', 'Idea', 'Help']);
const uuidV7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function captureHost(env: Env) {
  return env.POSTHOG_HOST?.replace(/\/$/, '') || defaultCaptureHost;
}

async function readBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Missing body');
  const decoder = new TextDecoder();
  let body = '';
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(body + decoder.decode()) as Record<string, unknown>;
      size += value.byteLength;
      if (size > 16_384) throw new Error('Body too large');
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

async function captureFeedback(request: Request, env: Env, headers: Headers) {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (!(await env.FEEDBACK_LIMIT.limit({ key: ip })).success)
    return new Response(null, { status: 429, headers });

  let body;
  try {
    body = await readBody(request);
  } catch {
    return new Response(null, { status: 400, headers });
  }
  const { uuid, timestamp, message, source, category, attempt } = body ?? {};
  if (
    typeof uuid !== 'string' ||
    !uuidV7.test(uuid) ||
    typeof timestamp !== 'string' ||
    Date.parse(timestamp) !== parseInt(uuid.replaceAll('-', '').slice(0, 12), 16) ||
    Date.parse(timestamp) > Date.now() + 300_000 ||
    typeof message !== 'string' ||
    !message.trim() ||
    message.length > 2000 ||
    (source !== 'automatic' && source !== 'manual') ||
    (category !== undefined &&
      (source !== 'manual' || typeof category !== 'string' || !categories.has(category))) ||
    typeof attempt !== 'number' ||
    !Number.isSafeInteger(attempt) ||
    attempt < 1
  )
    return new Response(null, { status: 400, headers });

  try {
    const upstream = await fetch(captureHost(env) + '/i/v1/analytics/events', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + env.POSTHOG_PROJECT_TOKEN,
        'Content-Type': 'application/json',
        'User-Agent': userAgent,
        'PostHog-Sdk-Info': 'gtnh-recipe-browser-feedback/1.0.0',
        'PostHog-Request-Id': uuid,
        'PostHog-Attempt': String(attempt),
        'PostHog-Request-Timestamp': new Date().toISOString(),
      },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        created_at: timestamp,
        batch: [
          {
            event: 'feedback_submitted',
            uuid,
            distinct_id: uuid,
            timestamp,
            options: { process_person_profile: false },
            properties: {
              message: message.trim(),
              source,
              ...(category && { category }),
              $geoip_disable: true,
            },
          },
        ],
      }),
    });
    if (upstream.ok) {
      const receipt = (await upstream.json()) as { results?: Record<string, { result: string }> };
      if (receipt.results?.[uuid]?.result === 'ok')
        return Response.json({ results: { [uuid]: { result: 'ok' } } }, { headers });
    }
    console.warn('Feedback delivery rejected', upstream.status);
  } catch {
    // The browser retains the submission and retries using the same UUID.
  }
  return new Response(null, { status: 502, headers });
}

async function captureVisit(env: Env, request: Request) {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (!(await env.VISIT_LIMIT.limit({ key: ip })).success) return;
  const response = await fetch(captureHost(env) + '/i/v0/e/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': userAgent },
    body: JSON.stringify({
      api_key: env.POSTHOG_PROJECT_TOKEN,
      event: 'analytics_fallback_visit',
      distinct_id: crypto.randomUUID(),
      properties: { $process_person_profile: false, $geoip_disable: true },
    }),
    signal: AbortSignal.timeout(5000),
  });
  await response.body?.cancel();
}

export default {
  async fetch(request: Request, env: Env, context: { waitUntil(task: Promise<void>): void }) {
    const path = new URL(request.url).pathname;
    const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' });
    if (request.headers.get('Origin') !== env.SITE_ORIGIN)
      return new Response(null, { status: 403, headers });
    headers.set('Access-Control-Allow-Origin', env.SITE_ORIGIN);

    if (path === '/visit' && request.method === 'GET') {
      if (request.headers.get('DNT') !== '1' && request.headers.get('Sec-GPC') !== '1')
        context.waitUntil(captureVisit(env, request).catch(() => {}));
      return new Response(null, { status: 204, headers });
    }
    if (path !== '/feedback') return new Response(null, { status: 404, headers });
    if (request.method === 'OPTIONS') {
      headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
      headers.set('Access-Control-Allow-Headers', 'Content-Type');
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== 'POST') return new Response(null, { status: 405, headers });
    return captureFeedback(request, env, headers);
  },
};
