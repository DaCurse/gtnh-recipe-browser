import { describe, expect, it } from 'vitest';
import { findTabProblems } from '../tools/data-export/nei-tabs';

const page = { slots: [{ alternatives: [{ goodsId: 'i:minecraft:stone:0' }] }] };
const tab = (handlerId: string, place: number, pages: Array<typeof page> = [page]) => ({
  handlerId,
  tabName: handlerId,
  hidden: false,
  craftingIndex: place,
  craftingSerial: false,
  pages,
});

describe('captured NEI tabs', () => {
  it('accepts complete tabs and those the game leaves empty', () => {
    expect(findTabProblems([tab('a', 0), tab('b', 1), tab('c', 2, [])], ['c|c'])).toEqual([]);
  });

  it('names blank, empty and merged tabs', () => {
    const blank = { slots: [{ alternatives: [] }] };
    expect(findTabProblems([tab('a', 1), tab('b', 2, [page, blank]), tab('c', 3, [])], [])).toEqual(
      [
        '1 tabs share their identity with another one (craftingIndex)',
        'b|b: 1 of 2 pages are blank',
        'c|c: no pages were captured',
      ],
    );
  });

  it('leaves diagrams to their own exporter', () => {
    expect(findTabProblems([tab('neicustomdiagram.a', 0, [{ slots: [] }])], [])).toEqual([]);
  });
});
