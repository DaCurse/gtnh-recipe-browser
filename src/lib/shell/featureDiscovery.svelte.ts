export type Feature = 'finder' | 'quests';

const storageKey = (feature: Feature) => `gtnh-${feature}-discovered`;

function isStored(feature: Feature): boolean {
  try {
    return localStorage.getItem(storageKey(feature)) === '1';
  } catch {
    return false;
  }
}

/** Features the visitor has opened before; the others carry a "new" dot. */
export const discovered = $state<Record<Feature, boolean>>({
  finder: isStored('finder'),
  quests: isStored('quests'),
});

export function discover(feature: Feature): void {
  if (discovered[feature]) return;
  discovered[feature] = true;
  try {
    localStorage.setItem(storageKey(feature), '1');
  } catch {
    /* Storage is optional. */
  }
}
