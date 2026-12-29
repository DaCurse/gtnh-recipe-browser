export type Feature = 'finder' | 'quests' | 'multiblocks' | 'topic-recipes' | 'topic-usages';

/** Raise a number to show the dot again, also to visitors who knew a feature before it changed. */
const REVISIONS: Partial<Record<Feature, number>> = { finder: 2 };

function storageKey(feature: Feature): string {
  const revision = REVISIONS[feature];
  return `gtnh-${feature}${revision ? `-${revision}` : ''}-discovered`;
}

function isStored(feature: Feature): boolean {
  try {
    return localStorage.getItem(storageKey(feature)) === '1';
  } catch {
    return false;
  }
}

/** Features the visitor has opened before. Others carry a "new" dot or start a guide. */
export const discovered = $state<Record<Feature, boolean>>({
  finder: isStored('finder'),
  quests: isStored('quests'),
  multiblocks: isStored('multiblocks'),
  'topic-recipes': isStored('topic-recipes'),
  'topic-usages': isStored('topic-usages'),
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
