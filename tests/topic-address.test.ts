import { describe, expect, it } from 'vitest';
import { appAddress, isTopicOf, shownAddress, type TopicPage } from '../src/lib/topics/topicPage';

const site = 'https://example.com/browser/';
const page: TopicPage = {
  path: '/browser/materials/steel/',
  address: new URL(`${site}?version=v1&item=i:gt:steel&view=recipes`),
  title: 'Steel',
  parts: { intro: null, details: null },
};
const at = (path: string) => new URL(path, site).href;

describe('the address of a topic page', () => {
  it('stands for an item in the app', () => {
    expect(appAddress(page, at('materials/steel/#s2')).href).toBe(page.address.href);
    expect(appAddress(page, at('?item=other')).href).toBe(at('?item=other'));
    expect(appAddress(undefined, at('?item=other')).href).toBe(at('?item=other'));
  });

  it('stays while the app shows that item', () => {
    const same = new URL(at('?view=recipes&item=i%3Agt%3Asteel&version=v1'));
    expect(shownAddress(same, page)).toBe(page.path);
    const filtered = new URL(at('?version=v1&item=i:gt:steel&view=recipes&recipe-filter=iron'));
    expect(shownAddress(filtered, page)).toBe(filtered.href);
  });

  it('is about one item in one version', () => {
    expect(isTopicOf('i:gt:steel', 'v1', page)).toBe(true);
    expect(isTopicOf('i:gt:steel', 'v2', page)).toBe(false);
    expect(isTopicOf('i:gt:iron', 'v1', page)).toBe(false);
    expect(isTopicOf('i:gt:steel', 'v1', undefined)).toBe(false);
  });
});
