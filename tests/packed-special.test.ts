import { encode } from '@msgpack/msgpack';
import { describe, expect, it } from 'vitest';
import type { PackedSpecialRecord } from '../src/lib/dataset/datasetSchema';
import { compactSpecialRecords, expandSpecialRecords } from '../src/lib/dataset/packedSpecial';

const bees = Array.from({ length: 40 }, (_, index) => `i:Forestry:beeDroneGE:0:${index}`).sort();

function record(id: string, output: string): PackedSpecialRecord {
  return {
    id: `nei-bees:${id}`,
    category: 'nei-bees',
    title: 'Bee Breeding',
    searchText: `Bee Breeding [25%] ${output} ${bees.join(' ')}`,
    goodsIds: [...bees, output].sort(),
    productionGoodsIds: [output],
    usageGoodsIds: bees,
    recipesLookupId: `special:nei-bees:${id}:recipes`,
    usagesLookupId: `special:nei-bees:${id}:usages`,
    serviceIconId: 'service:nei-bees',
    payload: {
      slots: [
        { goodsIds: bees, x: 1 },
        { goodsIds: [output], x: 2 },
      ],
    },
  };
}

describe('packed special records', () => {
  it('stores each long goods list once and restores every record', () => {
    const records = [record('a', 'i:x:queen:0'), record('b', 'i:x:queen:1')];
    const packed = compactSpecialRecords('nei-bees', records);
    expect(packed.lists).toHaveLength(1);
    expect(encode(packed).length).toBeLessThan(encode(records).length / 4);
    expect(expandSpecialRecords(packed.records, packed.lists)).toEqual(
      records.map((value) => ({ ...value, searchText: 'Bee Breeding [25%]' })),
    );
  });

  it('keeps fields that cannot be derived', () => {
    const value = {
      ...record('a', 'i:x:queen:0'),
      goodsIds: ['i:x:unrelated:0'],
      recipesLookupId: 'shared:recipes',
      serviceIconId: 'service:other',
      searchText: 'Bee i:not:listed:0',
    };
    const packed = compactSpecialRecords('nei-bees', [value]);
    expect(expandSpecialRecords(packed.records, packed.lists)).toEqual([value]);
  });

  it('gives a list the same identity whatever else the shard holds', () => {
    const alone = compactSpecialRecords('nei-bees', [record('a', 'i:x:queen:0')]);
    const both = compactSpecialRecords('nei-bees', [
      record('0', 'i:x:queen:9'),
      record('a', 'i:x:queen:0'),
    ]);
    expect(both.lists).toEqual(alone.lists);
    expect(both.records[1]).toEqual(alone.records[0]);
  });

  it('rejects a missing list', () => {
    const packed = compactSpecialRecords('nei-bees', [record('a', 'i:x:queen:0')]);
    expect(() => expandSpecialRecords(packed.records, [])).toThrow('missing goods list');
  });
});
