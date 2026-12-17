import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  advance,
  MINUTE,
  newEngagement,
  readyForInvitation,
  settle,
} from '../src/lib/feedback/engagement';
import { createSubmission, sendSubmission } from '../src/lib/feedback/submission';

const DAY = 1440 * MINUTE;

describe('feedback invitations', () => {
  it('requires both engagement gates and respects opting out', () => {
    const state = newEngagement(() => 0.5);
    expect(state.threshold).toBe(4 * MINUTE);
    state.activeMs = state.threshold;
    state.interactions = 9;
    expect(readyForInvitation(state)).toBe(false);
    state.interactions++;
    expect(readyForInvitation(state)).toBe(false);
    state.activeMs = 5 * MINUTE - 1;
    expect(readyForInvitation(state)).toBe(false);
    state.activeMs++;
    expect(readyForInvitation(state)).toBe(true);
    state.enabled = false;
    expect(readyForInvitation(state)).toBe(false);
  });

  it('counts expired invitations as ignored and starts fresh after each cooldown', () => {
    const state = newEngagement(() => 0);
    state.activeMs = state.threshold;
    state.interactions = 10;
    state.invitationUntil = MINUTE;
    advance(state, MINUTE);
    expect(state.cooldownUntil).toBe(MINUTE + 7 * DAY);
    expect(readyForInvitation(state)).toBe(false);
    advance(state, state.cooldownUntil, () => 0.999);
    expect(state.activeMs).toBe(0);
    expect(state.interactions).toBe(0);
    expect(state.threshold).toBeGreaterThan(5 * MINUTE);
    settle(state, 'ignored', 8 * DAY);
    expect(state.cooldownUntil).toBe(38 * DAY);
    settle(state, 'dismissed', 38 * DAY);
    expect(state.cooldownUntil).toBe(128 * DAY);
    expect(state.ignored).toBe(0);
    settle(state, 'submitted', 39 * DAY);
    expect(state.cooldownUntil).toBe(129 * DAY);
  });
});

describe('anonymous feedback delivery', () => {
  beforeEach(() => {
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_POSTHOG_TOKEN', 'phc_official');
    vi.stubEnv('VITE_SITE_URL', 'https://dacurse.github.io/gtnh-recipe-browser/');
    vi.stubGlobal('location', new URL('https://dacurse.github.io/gtnh-recipe-browser/'));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('requires a receipt for this submission and retains the same UUID on retry', async () => {
    const submission = createSubmission('A suggestion', 'automatic');
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ results: {} }))
      .mockResolvedValueOnce(Response.json({ results: { [submission.uuid]: { result: 'ok' } } }));
    vi.stubGlobal('fetch', fetch);
    await expect(sendSubmission(submission, 1)).rejects.toThrow();
    await expect(sendSubmission(submission, 2)).resolves.toBeUndefined();
    const batch = fetch.mock.calls.map(([, request]) => JSON.parse(request.body).batch);
    expect(batch[0]).toEqual(batch[1]);
    for (const [index, [, request]] of fetch.mock.calls.entries()) {
      expect(request.headers).toMatchObject({
        'PostHog-Request-Id': submission.uuid,
        'PostHog-Attempt': String(index + 1),
        'PostHog-Request-Timestamp': expect.any(String),
        'PostHog-Sdk-Info': expect.any(String),
      });
    }
    expect(submission.uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab]/);
    expect(submission.distinct_id).toBe(submission.uuid);
    expect(submission.options.process_person_profile).toBe(false);
    expect(submission.properties).toEqual({
      message: 'A suggestion',
      source: 'automatic',
      $geoip_disable: true,
    });
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
  });
});
