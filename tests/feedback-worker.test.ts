import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../tools/feedback-worker';
import { createSubmission, sendSubmission } from '../src/lib/feedback/submission';

const origin = 'https://dacurse.github.io';
const endpoint = 'https://feedback.example';
const allow = { limit: async () => ({ success: true }) };
const env = {
  SITE_ORIGIN: origin,
  POSTHOG_PROJECT_TOKEN: 'test-key',
  FEEDBACK_LIMIT: allow,
  PIXEL_LIMIT: allow,
};
const context = { waitUntil: vi.fn() };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  context.waitUntil.mockClear();
});

describe('feedback delivery', () => {
  it('sends through the configured endpoint and preserves the upstream receipt', async () => {
    vi.stubEnv('VITE_FEEDBACK_WORKER_URL', endpoint);
    const submission = createSubmission('A suggestion', 'manual', 'Idea');
    const upstream = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
      Response.json({ results: { [submission.uuid]: { result: 'ok' } } }),
    );
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (url !== endpoint + '/feedback') return upstream(url, init);
      const headers = new Headers(init.headers);
      headers.set('Origin', origin);
      headers.set('CF-Connecting-IP', '192.0.2.3');
      expect(init.credentials).toBe('omit');
      expect(headers.has('Authorization')).toBe(false);
      return worker.fetch(new Request(url, { ...init, headers }), env, context);
    });
    await sendSubmission(submission, 1);
    const [, sent] = upstream.mock.calls[0]!;
    expect(JSON.parse(String(sent.body)).batch).toEqual([submission]);
    expect(sent.headers).toHaveProperty('User-Agent', 'GTNHRecipeBrowserWorker/1.0');
    expect(sent.headers).not.toHaveProperty('CF-Connecting-IP');
  });

  it('rejects other origins and rate limits without forwarding', async () => {
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    const submit = (requestOrigin: string) =>
      worker.fetch(
        new Request(endpoint + '/feedback', { method: 'POST', headers: { Origin: requestOrigin } }),
        { ...env, FEEDBACK_LIMIT: { limit: async () => ({ success: false }) } },
        context,
      );
    expect((await submit('https://elsewhere.example')).status).toBe(403);
    expect((await submit(origin)).status).toBe(429);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('serves an uncached image and records only privacy-eligible page loads', async () => {
    const upstream = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
      async () => new Response(),
    );
    vi.stubGlobal('fetch', upstream);
    const load = (headers: Record<string, string>) =>
      worker.fetch(
        new Request(endpoint + '/pixel.gif?ignored=search', {
          headers: { Origin: origin, ...headers },
        }),
        env,
        context,
      );
    await load({ DNT: '1' });
    await load({ 'Sec-GPC': '1' });
    expect(context.waitUntil).not.toHaveBeenCalled();
    const image = await load({ Referer: origin + '/?search=private', Cookie: 'ignored=yes' });
    expect(image.headers.get('Content-Type')).toBe('image/gif');
    expect(image.headers.get('Cache-Control')).toBe('no-store');
    await context.waitUntil.mock.calls[0]![0];
    const [, sent] = upstream.mock.calls[0]!;
    expect(JSON.parse(String(sent.body))).toEqual({
      api_key: 'test-key',
      event: 'noscript_page_load',
      distinct_id: expect.any(String),
      properties: { $process_person_profile: false, $geoip_disable: true },
    });
  });
});
