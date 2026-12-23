import type { CatalogEntry } from '../types';

type Identified = Pick<
  CatalogEntry,
  'id' | 'kind' | 'mod' | 'internalName' | 'numericId' | 'damage' | 'hasSubtypes'
>;

/** Ore dictionaries and pages have no identity in the game. */
const inGame = ({ id }: Identified) => /^[if][:~]/.test(id);

/**
 * The number after an item's name when F3+H is on, such as #0260 or #4096/11.
 * `TitleEnricher.getAdvancedInfo`, Chromatic Tooltips 1.0.38-GTNH.
 */
export function gameNumber(entry: Identified): string {
  const { kind, numericId, damage = 0, hasSubtypes = damage > 0 } = entry;
  if (!inGame(entry) || numericId === undefined) return '';
  if (kind === 'fluid' && numericId === 0) return '';
  const number = `#${String(numericId).padStart(4, '0')}`;
  return kind === 'item' && hasSubtypes ? `${number}/${damage}` : number;
}

/** The line above the mod's name when F3+H is on, such as minecraft:apple. */
export function registryName(entry: Identified): string {
  return inGame(entry) && entry.internalName ? `${entry.mod}:${entry.internalName}` : '';
}
