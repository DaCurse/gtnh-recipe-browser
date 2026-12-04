import { POSTHOG_HOST, PROJECT_TOKEN } from '../analytics';

export type FeedbackSource = 'automatic' | 'manual';
export const feedbackCategories = ['General', 'Bug', 'Idea', 'Help'] as const;
export type FeedbackCategory = (typeof feedbackCategories)[number];
export const MAX_FEEDBACK_LENGTH = 2000;

export function createSubmission(
  message: string,
  source: FeedbackSource,
  category?: FeedbackCategory,
) {
  const now = Date.now();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  // Capture v1 expects a UUIDv7. Its first six bytes encode Unix milliseconds.
  new DataView(bytes.buffer).setUint32(0, Math.floor(now / 65536));
  new DataView(bytes.buffer).setUint16(4, now % 65536);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const uuid = [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
  return {
    event: 'feedback_submitted',
    uuid,
    distinct_id: uuid,
    timestamp: new Date(now).toISOString(),
    options: { process_person_profile: false },
    properties: { message, source, ...(category && { category }), $geoip_disable: true },
  };
}

const deliveryAttempts = new WeakMap<ReturnType<typeof createSubmission>, number>();

export async function sendSubmission(submission: ReturnType<typeof createSubmission>) {
  const attempt = (deliveryAttempts.get(submission) ?? 0) + 1;
  deliveryAttempts.set(submission, attempt);
  const response = await fetch(POSTHOG_HOST + '/i/v1/analytics/events', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + PROJECT_TOKEN,
      'Content-Type': 'application/json',
      'PostHog-Sdk-Info': 'gtnh-recipe-browser-feedback/1.0.0',
      'PostHog-Request-Id': submission.uuid,
      'PostHog-Attempt': String(attempt),
      'PostHog-Request-Timestamp': new Date().toISOString(),
    },
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(12_000),
    body: JSON.stringify({ created_at: submission.timestamp, batch: [submission] }),
  });
  if (!response.ok) throw new Error('Feedback request failed');
  const receipt = (await response.json()) as {
    results?: Record<string, { result: string }>;
  };
  if (receipt.results?.[submission.uuid]?.result !== 'ok') {
    throw new Error('Feedback was not accepted');
  }
}
