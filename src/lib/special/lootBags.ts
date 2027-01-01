import type { SpecialDrop, SpecialRecord } from './specialData';

/*
 * EnhancedLootBags 1.3.4. A bag draws from its own drops and, if its group says so, from the
 * drops of one other bag. Fortune III leaves the other bag out (LootGroupsHandler
 * .getMergedGroupFromID). Exported drops are always the bag's own.
 */

const ENCHANTED_BAG = /^(i:enhancedlootbags:lootbag:\d+):[\da-f]+$/;

/** The bag without its enchantment, for the enchanted stacks in the catalog. All have Fortune III. */
export const plainLootBag = (id: string): string | undefined => ENCHANTED_BAG.exec(id)?.[1];

type LootBagPayload = {
  bagGoodsId?: string;
  /** The same bag with Fortune III, added by the repository. */
  fortuneBagGoodsId?: string;
  combineWithTrash?: boolean;
  drops?: Array<Pick<SpecialDrop, 'chance' | 'fortune'>>;
};

export const lootBagPayload = (record: SpecialRecord) => record.payload as LootBagPayload;

export const FORTUNE_LEVELS = [
  { value: 0, label: 'No Fortune' },
  { value: 1, label: 'Fortune I' },
  { value: 2, label: 'Fortune II' },
  { value: 3, label: 'Fortune III' },
];

/** The bag's page with the chances of a Fortune level. NEI opens the one of III for the enchanted bag. */
export function withFortune(
  record: SpecialRecord,
  level: number,
  enchantedBag?: string,
): SpecialRecord {
  const { drops = [], ...payload } = lootBagPayload(record);
  return {
    ...record,
    payload: {
      ...payload,
      ...(level > 0 && { bagGoodsId: enchantedBag }),
      ...(level === 3 && { combineWithTrash: false }),
      drops: drops.map((drop) => ({ ...drop, chance: drop.fortune?.[level] ?? drop.chance })),
    },
  };
}
