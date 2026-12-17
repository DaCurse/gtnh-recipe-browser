import { reportingConfig } from '../deployment';
import { createSubmission, sendSubmission } from './submission';

type Submission = ReturnType<typeof createSubmission>;
type Pending = { submission: Submission; attempts: number; retryAt: number };
const prefix = 'gtnh-feedback-outbox:';
const admissionKey = 'gtnh-feedback-recent';
const minute = 60_000;
const duplicateWindow = 10 * minute;
type Recent = { fingerprint: string; time: number };
let recent: Recent[] = [];
const pending = new Map<string, Pending>();
let flushing = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function persist(key: string, entry: Pending) {
  try {
    localStorage.setItem(key, JSON.stringify(entry));
    pending.delete(key);
  } catch {
    pending.set(key, entry);
  }
}

function available(): Map<string, Pending> {
  const entries = new Map(pending);
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key?.startsWith(prefix)) continue;
      const serialized = localStorage.getItem(key);
      if (!serialized) continue;
      try {
        const entry = JSON.parse(serialized) as Pending;
        if (entry.submission?.uuid === key.slice(prefix.length)) entries.set(key, entry);
      } catch {
        // A corrupt entry must not block the rest of the queue.
      }
    }
  } catch {
    // Storage can be unavailable.
  }
  return entries;
}

async function flush() {
  if (flushing || !navigator.onLine || !reportingConfig()) return;
  flushing = true;
  const deliver = async () => {
    for (const [key, entry] of available()) {
      if (entry.retryAt > Date.now()) continue;
      entry.attempts += 1;
      entry.retryAt = Date.now() + Math.min(2 ** entry.attempts * 1_000, 300_000);
      persist(key, entry);
      try {
        await sendSubmission(entry.submission, entry.attempts);
        pending.delete(key);
        try {
          localStorage.removeItem(key);
        } catch {
          // Reusing the same event ID makes another attempt safe.
        }
      } catch {
        // Keep the entry for the next retry.
      }
    }
  };
  try {
    if (navigator.locks) await navigator.locks.request(prefix, deliver);
    else await deliver();
  } finally {
    flushing = false;
    schedule();
  }
}

function schedule() {
  clearTimeout(timer);
  // Unconfigured deployments keep entries local and never attempt delivery.
  if (flushing || !navigator.onLine || !reportingConfig()) return;
  const dates = [...available().values()].map((entry) => entry.retryAt);
  if (dates.length)
    timer = setTimeout(() => void flush(), Math.max(0, Math.min(...dates) - Date.now()));
}

export async function queueFeedback(submission: Submission) {
  const normalized = submission.properties.message
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\p{Cf}/gu, '')
    .replace(/\p{White_Space}+/gu, ' ')
    .trim();
  if (!normalized) return false;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
  const fingerprint = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

  const admit = () => {
    const now = Date.now();
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(admissionKey) ?? 'null');
      if (Array.isArray(stored)) recent = stored;
    } catch {
      // Retain the in-memory gate when storage is unavailable.
    }
    recent = recent.filter((entry) => entry && entry.time > now - duplicateWindow);
    if (
      recent.some((entry) => entry.fingerprint === fingerprint) ||
      recent.filter((entry) => entry.time > now - minute).length >= 3
    )
      return false;
    recent.push({ fingerprint, time: now });
    try {
      localStorage.setItem(admissionKey, JSON.stringify(recent));
    } catch {
      // The in-memory gate still covers repeated submissions on this page.
    }
    enqueue(submission);
    return true;
  };
  return navigator.locks ? navigator.locks.request(admissionKey, admit) : admit();
}

function enqueue(submission: Submission) {
  const key = prefix + submission.uuid;
  const entry = { submission, attempts: 0, retryAt: 0 };
  persist(key, entry);
  schedule();
}

export function startFeedbackDelivery() {
  if (!reportingConfig()) return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key?.startsWith(prefix)) schedule();
  };
  window.addEventListener('online', schedule);
  window.addEventListener('storage', onStorage);
  schedule();
  return () => {
    window.removeEventListener('online', schedule);
    window.removeEventListener('storage', onStorage);
  };
}
