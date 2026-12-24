import type { CatalogBrowseEntry } from '../types';

export type CatalogFilter =
  'all' | 'itemsAndBlocks' | 'items' | 'blocks' | 'fluids' | 'multiblocks';

interface FilterOption {
  value: CatalogFilter;
  label: string;
  /** Pictures in `assets/item-filter`. Two are drawn over each other. */
  icons: string[];
  /** What the list counts, for one and for more. */
  counted: [one: string, more: string];
}

const options: FilterOption[] = [
  {
    value: 'all',
    label: 'Everything',
    icons: ['all'],
    counted: ['item or fluid', 'items and fluids'],
  },
  {
    value: 'itemsAndBlocks',
    label: 'Items & blocks',
    icons: ['blocks', 'items'],
    counted: ['item or block', 'items and blocks'],
  },
  { value: 'items', label: 'Items', icons: ['items'], counted: ['item', 'items'] },
  { value: 'blocks', label: 'Blocks', icons: ['blocks'], counted: ['block', 'blocks'] },
  { value: 'fluids', label: 'Fluids', icons: ['fluids'], counted: ['fluid', 'fluids'] },
  {
    value: 'multiblocks',
    label: 'Multiblocks',
    icons: ['multiblocks'],
    counted: ['multiblock', 'multiblocks'],
  },
];

/** The filters that a version has the data for. */
export function catalogFilterOptions(
  entries: readonly CatalogBrowseEntry[],
  hasMultiblocks: boolean,
): FilterOption[] {
  const knowsBlocks = entries.some((entry) => entry.isBlock);
  return options.filter(({ value }) => {
    if (value === 'items' || value === 'blocks') return knowsBlocks;
    return value !== 'multiblocks' || hasMultiblocks;
  });
}

export function filterCatalog(
  entries: readonly CatalogBrowseEntry[],
  filter: CatalogFilter,
  controllers?: ReadonlyMap<string, unknown>,
): readonly CatalogBrowseEntry[] {
  switch (filter) {
    case 'all':
      return entries;
    case 'itemsAndBlocks':
      return entries.filter(({ kind }) => kind === 'item');
    case 'items':
      return entries.filter(({ kind, isBlock }) => kind === 'item' && !isBlock);
    case 'blocks':
      return entries.filter(({ isBlock }) => isBlock);
    case 'fluids':
      return entries.filter(({ kind }) => kind === 'fluid');
    case 'multiblocks':
      return entries.filter(({ variantIds }) => variantIds.some((id) => controllers?.has(id)));
  }
}
