import { GLOSSARY, groupOfPath, type TopicGroup } from './topicGroups';
import { topicPage } from './topicPage';

/** What a page view says about pages with an address of their own. See `docs/analytics-and-feedback.md`. */
type PageOrigin = Partial<Record<'topic_group' | 'from_page' | 'from_group', string>>;

/** Where the visitor came from, if that is a topic page or a page of the glossary. */
function originOf(path: string): PageOrigin {
  const [folder, topic] = path.split('/');
  const group: TopicGroup | undefined = groupOfPath(`/${path}`);
  const page = `${folder}/` === GLOSSARY ? 'glossary' : group && topic ? 'topic' : undefined;
  return page ? { from_page: page, ...(group && { from_group: group }) } : {};
}

/** The page of this site whose link opened this document. Reloading it is not another visit. */
export function cameFrom(
  referrer = document.referrer,
  root = new URL('.', document.baseURI).href,
  [navigation] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[],
): PageOrigin {
  if (!referrer.startsWith(root) || (navigation && navigation.type !== 'navigate')) return {};
  return originOf(new URL(referrer).href.slice(root.length));
}

/**
 * Answers for one page view of the app after the other. A topic page is the first one. The next
 * shows that its visitor uses the app, which has taken over the page by then.
 */
export function pageOrigins(page = topicPage, origin = cameFrom()): () => PageOrigin {
  const group = page && groupOfPath(page.path);
  const origins: PageOrigin[] = [{ ...(group && { topic_group: group }), ...origin }];
  if (group) origins.push({ from_page: 'topic', from_group: group });
  return () => origins.shift() ?? {};
}
