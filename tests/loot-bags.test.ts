import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PackedSpecialShard } from '../src/lib/dataset/datasetSchema';
import { specialShardRecords } from '../src/lib/dataset/packedSpecial';
import { plainLootBag, withFortune } from '../src/lib/special/lootBags';
import { nativePage } from '../src/lib/special/nativePages';
import type { SpecialRecord } from '../src/lib/special/specialData';
import { openStore, storedVersions } from '../tools/shared-store/storeFiles';

const BAG = 'i:enhancedlootbags:lootbag:1';
const ENCHANTED = `${BAG}:30432707a57aba8767c24267c361cc8ce7763da0`;

const { record, native } = (
  JSON.parse(readFileSync('tests/fixtures/nei-layouts-v1/pages.json', 'utf8')) as Record<
    string,
    { record: SpecialRecord; native: { slots: Array<{ goodsIds: string[] }> } }
  >
)['loot-bag']!;

const page = (from: SpecialRecord) => nativePage(from, () => undefined)!;

const drop = (goodsId: string, weight: number, more: object = {}) => ({
  goodsId,
  amount: 1,
  weight,
  chance: weight / 200,
  fortune: [weight / 200, weight / 167, weight / 134, weight / 100],
  group: '',
  limitedDropCount: 0,
  randomAmount: false,
  ...more,
});
const bag = (...drops: object[]): SpecialRecord => ({
  id: 'lootbag:1',
  category: 'loot-bag',
  title: '',
  payload: { bagGoodsId: BAG, combineWithTrash: true, lootGroup: 'Trash', drops },
});

describe('loot bags', () => {
  it('groups and ranks drops like the captured NEI page', () => {
    const { slots } = page(record);
    expect(slots).toHaveLength(native.slots.length);
    // The export doesn't keep the order inside a group, and the capture stops at twelve items.
    for (const { goodsIds } of native.slots) {
      const drawn = slots.find((slot) => slot.goodsIds.includes(goodsIds[0]!))!.goodsIds;
      expect(drawn).toEqual(expect.arrayContaining(goodsIds));
      if (goodsIds.length < 12) expect(drawn).toHaveLength(goodsIds.length);
    }
    const weights = slots.slice(1).map(({ goods }) => goods!.weight!);
    expect(weights).toEqual([...weights].sort((left, right) => right - left));
  });

  it('shows what drops together in one slot with the chance of the group', () => {
    const [, group, single] = page(
      bag(
        drop('i:a:single:0', 30),
        drop('i:a:left:0', 20, { group: 'Pair', amount: 2 }),
        drop('i:a:right:0', 20, { group: 'pair', amount: 1 }),
      ),
    ).slots.map(({ goods }) => goods!);
    expect(group).toMatchObject({
      alternatives: ['i:a:left:0', 'i:a:right:0'],
      alternativeAmounts: [2, 1],
      weight: 40,
      tooltipNotes: ['All 2 items drop together'],
    });
    expect(group!.chance).toBeCloseTo(0.2);
    expect(group!.amount).toBeUndefined();
    expect(single).toMatchObject({ goodsId: 'i:a:single:0', amount: 1, tooltipNotes: [] });
  });

  it('tells random amounts and limits as NEI does', () => {
    const [, random, limited] = page(
      bag(
        drop('i:a:random:0', 20, { amount: 16, randomAmount: true }),
        drop('i:a:limited:0', 10, { limitedDropCount: 3 }),
      ),
    ).slots.map(({ goods }) => goods!);
    expect(random).toMatchObject({ alternativeAmounts: [16], tooltipNotes: ['Amount: 1–16'] });
    expect(random!.limit).toBeUndefined();
    expect(limited!.limit).toBe(3);
  });

  it('leaves out the other bag with Fortune III', () => {
    const plain = bag(drop('i:a:a:0', 60), drop('i:a:b:0', 40));
    expect(page(plain).texts.map(({ text }) => text)).toEqual(['Also has loot from:', 'Trash']);
    const { slots, texts } = page(withFortune(plain, 3, ENCHANTED));
    expect(texts).toEqual([]);
    expect(slots.map(({ goods }) => [goods!.goodsId, goods!.chance])).toEqual([
      [ENCHANTED, undefined],
      ['i:a:a:0', 0.6],
      ['i:a:b:0', 0.4],
    ]);
  });

  it('makes the other bag rarer with Fortune I and II', () => {
    const plain = bag(drop('i:a:a:0', 60), drop('i:a:b:0', 40));
    const chances = [1, 2].map((level) => {
      const { slots, texts } = page(withFortune(plain, level, ENCHANTED));
      expect(texts.map(({ text }) => text)).toEqual(['Also has loot from:', 'Trash']);
      expect(slots[0]!.goods!.goodsId).toBe(ENCHANTED);
      return slots[1]!.goods!.chance;
    });
    expect(chances).toEqual([60 / 167, 60 / 134]);
  });

  it('knows enchanted bags from plain ones', () => {
    expect(plainLootBag(ENCHANTED)).toBe(BAG);
    expect(plainLootBag(BAG)).toBeUndefined();
  });

  // LootGroupsHandler.calcPercentageFromWeight, on what every version recorded from the game.
  it('has the whole Fortune III pool of every published bag', { timeout: 30_000 }, async () => {
    for (const { version } of await storedVersions('public/store')) {
      const { gtnhVersion, specialDataShards } = version.manifest;
      const { reader, close } = openStore('public/store', version);
      const { goods } = (await reader.part('start')) as {
        goods: Array<{ id: string; tooltipId: string }>;
      };
      const enchanted = goods.filter(({ id }) => plainLootBag(id));
      expect(enchanted.every(({ tooltipId }) => tooltipId.endsWith('Fortune III'))).toBe(true);
      const bags = new Set(enchanted.map(({ id }) => plainLootBag(id)));
      const shards = specialDataShards.filter((shard) => shard.specialViewTypeId === 'loot-bag');
      expect(shards.length, gtnhVersion).toBeGreaterThan(0);
      for (const { logicalId } of shards)
        for (const { id, payload } of specialShardRecords(
          (await reader.part(logicalId)) as PackedSpecialShard,
        )) {
          const { bagGoodsId, combineWithTrash, maxWeight, drops } = payload as {
            bagGoodsId: string;
            combineWithTrash: boolean;
            maxWeight: number;
            drops: Array<{ weight: number; fortune: number[] }>;
          };
          expect(drops.reduce((sum, { weight }) => sum + weight, 0)).toBe(maxWeight);
          const off = drops.filter(
            ({ weight, fortune }) => Math.abs(fortune[3]! - weight / maxWeight) > 0.000051,
          );
          expect(off, `${gtnhVersion} ${id}`).toEqual([]);
          if (combineWithTrash) expect(bags, `${gtnhVersion} ${id}`).toContain(bagGoodsId);
        }
      await close();
    }
  });
});
