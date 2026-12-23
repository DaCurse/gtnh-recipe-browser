import worn from '../generated/worn-items.json';
import type { CatalogEntry } from '../types';

/** Recipes write this for an item with any metadata. */
const ANY_METADATA = 32767;

const itemType = ({ mod, internalName }: CatalogEntry) => `${mod}:${internalName}`;

/**
 * The game shows metadata next to an item's number only where it tells items apart.
 * Datasets from before the export recorded that need a guess: such items are listed with
 * more than metadata 0, and so are worn tools, which are known.
 */
export function markSubtypes(entries: CatalogEntry[]): void {
  const types = new Set(
    entries
      .filter(({ kind, damage }) => kind === 'item' && damage && damage !== ANY_METADATA)
      .map(itemType),
  );
  for (const type of worn as string[]) types.delete(type);
  for (const entry of entries)
    if (entry.kind === 'item') entry.hasSubtypes ??= types.has(itemType(entry));
}
