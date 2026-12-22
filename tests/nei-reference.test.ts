import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findTabsToReview, REFERENCE_DIRECTORY } from '../tools/data-export/nei-reference';

const tab = {
  class: 'mod.Handler',
  tabName: 'Bee Tree',
  handlerId: 'mod.Handler',
  width: 166,
  height: 84,
};

describe('NEI tabs that need a comparison with the game', () => {
  it('lists new and redrawn tabs until someone compared them', () => {
    const empty = { schemaVersion: 1 as const, tabs: {} };
    const [found, ...rest] = findTabsToReview([tab, { ...tab, tabName: 'x', hidden: true }], empty);
    expect(rest).toEqual([]);
    expect(found).toMatchObject({ name: 'Bee Tree', reason: 'new' });
    const reviewed = { ...empty, tabs: { [found!.id]: { layouts: [found!.layout], pages: [] } } };
    expect(findTabsToReview([tab], reviewed)).toEqual([]);
    const [redrawn] = findTabsToReview([{ ...tab, height: 90 }], reviewed);
    expect(redrawn).toMatchObject({ name: 'Bee Tree', reason: 'changed' });
    // An older GTNH version keeps the layout that was compared for it.
    reviewed.tabs[found!.id]!.layouts.push(redrawn!.layout);
    expect(findTabsToReview([tab, { ...tab, height: 90 }], reviewed)).toEqual([]);
  });

  it('keeps every reference picture once and only while a tab uses it', () => {
    if (!existsSync(REFERENCE_DIRECTORY)) return;
    const { tabs } = JSON.parse(readFileSync(`${REFERENCE_DIRECTORY}/index.json`, 'utf8')) as {
      tabs: Record<string, { pages: Array<{ picture: string }> }>;
    };
    const used = new Set(
      Object.values(tabs).flatMap(({ pages }) => pages.map(({ picture }) => picture)),
    );
    const files = readdirSync(REFERENCE_DIRECTORY).filter((file) => file.endsWith('.webp'));
    expect([...used].sort()).toEqual(files.sort());
  });
});
