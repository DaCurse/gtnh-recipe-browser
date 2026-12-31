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

/** The page NEI opens for the enchanted bag: only its own drops, with their Fortune III chances. */
export function withFortune(record: SpecialRecord, enchantedBag: string): SpecialRecord {
  const { drops = [], ...payload } = lootBagPayload(record);
  return {
    ...record,
    payload: {
      ...payload,
      bagGoodsId: enchantedBag,
      combineWithTrash: false,
      drops: drops.map((drop) => ({ ...drop, chance: drop.fortune?.[3] ?? drop.chance })),
    },
  };
}
