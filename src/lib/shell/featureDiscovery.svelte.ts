import { NEWS } from './news';

export type Feature =
  'finder' | 'quests' | 'multiblocks' | 'news' | 'topic-recipes' | 'topic-usages';

/** Raise a number to show the dot again, also to visitors who knew a feature before it changed. */
const REVISIONS: Partial<Record<Feature, number>> = {
  finder: 2,
  news: NEWS.reduce((lines, { news }) => lines + news.length, 0),
};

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

/** Everything is new on a first visit, so nothing is news. */
function isFirstVisit(): boolean {
  try {
    return !Object.keys(localStorage).some((key) => key.startsWith('gtnh-'));
  } catch {
    return true;
  }
}
const firstVisit = isFirstVisit();

/** Features the visitor has opened before. Others carry a "new" dot or start a guide. */
export const discovered = $state<Record<Feature, boolean>>({
  finder: isStored('finder'),
  quests: isStored('quests'),
  multiblocks: isStored('multiblocks'),
  news: isStored('news'),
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

if (firstVisit) discover('news');
