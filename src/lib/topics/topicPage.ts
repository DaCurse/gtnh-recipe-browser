/**
 * Topic pages have addresses of their own, such as `materials/steel/`, and show an item of the
 * app. They come filled in, and the app takes over once it has loaded. See `docs/topic-pages.md`.
 */
export type TopicPart = 'intro' | 'details';

export interface TopicPage {
  path: string;
  /** The address in the app that shows the same. */
  address: URL;
  title: string;
  parts: Record<TopicPart, Element | null>;
}

function readTopicPage(): TopicPage | undefined {
  const address = document.querySelector<HTMLMetaElement>('meta[name="app-address"]')?.content;
  if (!address) return undefined;
  return {
    path: location.pathname,
    address: new URL(address, document.baseURI),
    title: document.title,
    parts: {
      intro: document.querySelector('[data-topic="intro"]'),
      details: document.querySelector('[data-topic="details"]'),
    },
  };
}

export const topicPage = typeof document === 'undefined' ? undefined : readTopicPage();

/** Where the visitor is in the app. */
export function appAddress(page = topicPage, current = location.href): URL {
  const url = new URL(current);
  return page && url.pathname === page.path ? new URL(page.address) : url;
}

const sorted = ({ searchParams }: URL) =>
  JSON.stringify([...searchParams].sort(([left], [right]) => (left < right ? -1 : 1)));

/** What the address bar says for an address in the app. */
export const shownAddress = (url: URL, page = topicPage): string =>
  page && sorted(url) === sorted(page.address) ? page.path : url.href;

/** The page is about one item, in one version. */
export function isTopicOf(item: string, datasetId: string, page = topicPage): boolean {
  const topic = page?.address.searchParams;
  return topic?.get('item') === item && topic.get('version') === datasetId;
}
