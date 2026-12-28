import { describe, expect, it, vi } from 'vitest';
import { cameFrom, pageOrigins } from '../src/lib/topics/pageOrigin';
import type { TopicPage } from '../src/lib/topics/topicPage';

const root = 'https://example.com/browser/';
const from = (referrer: string, type = 'navigate') =>
  cameFrom(referrer, root, [{ type } as PerformanceNavigationTiming]);

describe('where a page view came from', () => {
  it('is a topic page or a page of the glossary', () => {
    expect(from(`${root}materials/steel/`)).toEqual({
      from_page: 'topic',
      from_group: 'materials',
    });
    expect(from(`${root}glossary/`)).toEqual({ from_page: 'glossary' });
    expect(from(`${root}glossary/machines/`)).toEqual({
      from_page: 'glossary',
      from_group: 'machines',
    });
  });

  it.each([
    ['no page', ''],
    ['another site', 'https://www.google.com/'],
    ['another project of the same site', 'https://example.com/other/materials/steel/'],
    ['the app', `${root}?item=i:gt:steel&view=recipes`],
    ['a folder that only forwards', `${root}materials/`],
    ['a page that hides its address', root],
  ])('is not %s', (_name, referrer) => expect(from(referrer)).toEqual({}));

  it.each(['reload', 'back_forward'])('is told once, and not after a %s', (type) =>
    expect(from(`${root}glossary/`, type)).toEqual({}),
  );
});

describe('the page views of a document', () => {
  const topic = { path: '/browser/materials/steel/' } as TopicPage;

  it('start with a topic page, whose next view is the first use of the app', () => {
    const next = pageOrigins(topic, { from_page: 'glossary' });
    expect([next(), next(), next()]).toEqual([
      { topic_group: 'materials', from_page: 'glossary' },
      { from_page: 'topic', from_group: 'materials' },
      {},
    ]);
  });

  it('tell only the first time what opened the app', () => {
    const next = pageOrigins(undefined, { from_page: 'glossary' });
    expect([next(), next()]).toEqual([{ from_page: 'glossary' }, {}]);
  });
});

it.each([
  ['glossary/', { screen: 'glossary' }],
  ['glossary/machines/', { screen: 'glossary', topic_group: 'machines' }],
  ['materials/old/', { screen: 'removed_topic', topic_group: 'materials' }],
])('reports one page view of %s', async (path, properties) => {
  const trackEvent = vi.fn();
  vi.resetModules();
  vi.doMock('../src/lib/analytics', () => ({ trackEvent }));
  vi.stubGlobal('location', new URL(path, root));
  vi.stubGlobal('document', { referrer: '', baseURI: root, querySelector: () => null });
  try {
    await import('../src/glossary');
    expect(trackEvent.mock.calls).toEqual([['$pageview', properties]]);
  } finally {
    vi.unstubAllGlobals();
    vi.doUnmock('../src/lib/analytics');
  }
});
