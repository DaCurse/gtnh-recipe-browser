export const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const INVITATION_DURATION = 30_000;
export const STORAGE_KEY = 'gtnh-feedback-preferences';

export interface Engagement {
  enabled: boolean;
  activeMs: number;
  threshold: number;
  interactions: number;
  ignored: number;
  cooldownUntil: number;
  invitationUntil: number;
}

export function newEngagement(random = Math.random): Engagement {
  return {
    enabled: true,
    activeMs: 0,
    threshold: (2 + 4 * random()) * MINUTE,
    interactions: 0,
    ignored: 0,
    cooldownUntil: 0,
    invitationUntil: 0,
  };
}

export function requiredActiveMs(state: Engagement): number {
  // Keep saved thresholds in their original range so existing progress carries forward.
  return state.threshold * 1.25;
}

export function readyForInvitation(state: Engagement) {
  return (
    state.enabled &&
    !state.cooldownUntil &&
    !state.invitationUntil &&
    state.activeMs >= requiredActiveMs(state) &&
    state.interactions >= 10
  );
}

export function settle(
  state: Engagement,
  outcome: 'ignored' | 'dismissed' | 'submitted',
  now: number,
) {
  state.ignored = outcome === 'ignored' ? state.ignored + 1 : 0;
  const days = outcome === 'ignored' ? (state.ignored >= 2 ? 30 : 7) : 90;
  state.cooldownUntil = now + days * DAY;
  state.invitationUntil = 0;
}

export function advance(state: Engagement, now: number, random = Math.random) {
  if (state.invitationUntil && now >= state.invitationUntil) {
    settle(state, 'ignored', state.invitationUntil);
  }
  if (state.cooldownUntil && now >= state.cooldownUntil) {
    Object.assign(state, newEngagement(random), { enabled: state.enabled, ignored: state.ignored });
  }
}

export function readEngagement(): Engagement {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Engagement | null;
    if (
      stored &&
      typeof stored.enabled === 'boolean' &&
      [
        stored.activeMs,
        stored.threshold,
        stored.interactions,
        stored.ignored,
        stored.cooldownUntil,
        stored.invitationUntil,
      ].every((value) => Number.isFinite(value) && value >= 0) &&
      stored.threshold >= 2 * MINUTE &&
      stored.threshold <= 6 * MINUTE
    )
      return stored;
  } catch {
    // The manual form and in-memory engagement still work when storage is unavailable.
  }
  return newEngagement();
}

export function saveEngagement(state: Engagement) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage can be unavailable in private browsing or full.
  }
}
