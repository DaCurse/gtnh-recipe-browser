import type { CatalogEntry } from '../types';

/** Recipes write this for an item with any metadata. */
const ANY_METADATA = 32767;

const itemType = ({ mod, internalName }: CatalogEntry) => `${mod}:${internalName}`;

/**
 * The game shows metadata next to an item's number only where it tells items apart.
 * The export doesn't record that, but such items are listed with more than metadata 0,
 * and so are worn tools, which it does tell apart.
 */
export async function markSubtypes(entries: CatalogEntry[]): Promise<void> {
  const { default: worn } = await import('../generated/worn-items.json');
  const types = new Set(
    entries
      .filter(({ kind, damage }) => kind === 'item' && damage && damage !== ANY_METADATA)
      .map(itemType),
  );
  for (const type of worn as string[]) types.delete(type);
  for (const entry of entries)
    if (entry.kind === 'item') entry.hasSubtypes = types.has(itemType(entry));
}
