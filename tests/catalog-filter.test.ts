import { describe, expect, it } from 'vitest';
import {
  catalogFilterOptions,
  filterCatalog,
  type CatalogFilter,
} from '../src/lib/catalog/catalogFilter';
import { applyCatalogOrder } from '../src/lib/catalog/catalogOrderIndex';
import type { CatalogBrowseEntry } from '../src/lib/types';

function entry(id: string, numericId: number, variantIds = [id]): CatalogBrowseEntry {
  return {
    id,
    name: id,
    mod: 'fixture',
    kind: id.startsWith('f:') ? 'fluid' : 'item',
    numericId,
    variantIds,
  } as CatalogBrowseEntry;
}

const catalog = () => [
  entry('i:fixture:stone:0', 1),
  entry('i:fixture:ingot:0', 265),
  entry('i:fixture:machine:0', 700, ['i:fixture:machine:0', 'i:fixture:machine:1']),
  entry('f:fixture:water', 1),
];
const registryIds: [string, number][] = [
  ['i:fixture:stone', 1],
  ['i:fixture:ingot', 265],
  ['i:fixture:machine', 700],
];
const blocks: [number, number][] = [
  [1, 200],
  [700, 700],
];

describe('catalogue filter', () => {
  it('tells items, blocks, fluids and multiblocks apart', () => {
    const entries = catalog();
    applyCatalogOrder(entries, { registryIds, blocks });
    const controllers = new Map([['i:fixture:machine:1', 'nei-fixture']]);
    const shown = (filter: CatalogFilter) =>
      filterCatalog(entries, filter, controllers).map(({ id }) => id.split(':')[2]);
    expect(shown('all')).toEqual(['stone', 'ingot', 'machine', 'water']);
    expect(shown('itemsAndBlocks')).toEqual(['stone', 'ingot', 'machine']);
    expect(shown('items')).toEqual(['ingot']);
    expect(shown('blocks')).toEqual(['stone', 'machine']);
    expect(shown('fluids')).toEqual(['water']);
    expect(shown('multiblocks')).toEqual(['machine']);
  });

  it('offers only what the version has data for', () => {
    const entries = catalog();
    const offered = (hasMultiblocks: boolean) =>
      catalogFilterOptions(entries, hasMultiblocks).map(({ value }) => value);
    applyCatalogOrder(entries, { registryIds });
    expect(offered(false)).toEqual(['all', 'itemsAndBlocks', 'fluids']);
    applyCatalogOrder(entries, { registryIds, blocks });
    expect(offered(true)).toEqual([
      'all',
      'itemsAndBlocks',
      'items',
      'blocks',
      'fluids',
      'multiblocks',
    ]);
  });
});
