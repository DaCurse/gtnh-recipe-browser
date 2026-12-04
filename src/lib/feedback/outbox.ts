import { createSubmission, sendSubmission } from './submission';

type Submission = ReturnType<typeof createSubmission>;
type Pending = { submission: Submission; attempts: number; retryAt: number };
const prefix = 'gtnh-feedback-outbox:';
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
  if (flushing || !navigator.onLine) return;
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
  if (flushing || !navigator.onLine) return;
  const dates = [...available().values()].map((entry) => entry.retryAt);
  if (dates.length)
    timer = setTimeout(() => void flush(), Math.max(0, Math.min(...dates) - Date.now()));
}

export function queueFeedback(submission: Submission) {
  const key = prefix + submission.uuid;
  const entry = { submission, attempts: 0, retryAt: 0 };
  persist(key, entry);
  schedule();
}

export function startFeedbackDelivery() {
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
