import { readFileSync } from 'node:fs';
import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import { ZSTDDecoder } from 'zstddec';
import { describe, expect, it } from 'vitest';
import { dropCalculatedIds, restoreCalculatedIds } from '../src/lib/dataset/store/calculatedIds';
import { groupSimilarRecords, restoreRecordOrder } from '../src/lib/dataset/store/recordOrder';
import { decodeColumns, encodeColumns } from '../src/lib/dataset/store/columns';
import { nameMask } from '../tools/shared-store/searchMasks';
import { chooseMoment, groupDrawings, looksSame, visibleArea } from '../tools/shared-store/stills';
import { decompressWith } from '../src/lib/dataset/store/zstd';

const ids = ['i:a:one:0', 'i:a:two:0', 'g:group'];
const goods = { ids, numbers: new Map(ids.map((id, index) => [id, index])) };

describe('shared store columns', () => {
  it('returns the same values in the same key order', () => {
    const rows = [
      { id: ids[0], name: 'One', amount: 1, chance: 0.25, nested: { list: [ids[1], ids[2]] } },
      { id: ids[1], amount: -7, name: null, nested: { list: [] }, extra: [true, 'text', [3]] },
      { id: 'r~_-3qQdbdOOih3ooY2efSbg==', hash: '0076e86e0ba198a7', big: 2 ** 40, text: 'é§\n' },
      { id: 'plain', hash: '', big: -0, chance: Number.MAX_VALUE },
    ];
    const decoded = decodeColumns(encodeColumns(rows, goods), goods);
    expect(decoded).toStrictEqual(rows);
    expect(JSON.stringify(decoded)).toBe(JSON.stringify(rows));
  });

  it('returns long sorted and repeated columns', () => {
    const rows = Array.from({ length: 5000 }, (_, index) => ({
      order: index * 70_000,
      same: 'text',
      group: `name ${index % 7}`,
      members: [index % 3, 5],
    }));
    expect(decodeColumns(encodeColumns(rows, goods), goods)).toStrictEqual(rows);
    expect(decodeColumns(encodeColumns([], goods), goods)).toEqual([]);
  });

  it('rejects text it could not return', () => {
    expect(() => encodeColumns(['a\u0000b'], goods)).toThrow('reserved');
  });
});

describe('zstd with an older part as prefix', () => {
  it('decodes in Node and with the browser decoder', async () => {
    const source = readFileSync(new URL('../package-lock.json', import.meta.url));
    const prefix = new Uint8Array(source);
    const content = new Uint8Array(
      Buffer.from(source.toString('utf8').replaceAll('"dev": true', '"dev": false')),
    );
    const frame = zstdCompressSync(content, {
      params: { [constants.ZSTD_c_compressionLevel]: 12 },
      dictionary: prefix,
    } as Parameters<typeof zstdCompressSync>[1]);
    expect(frame.length).toBeLessThan(zstdCompressSync(content).length / 3);
    const decoder = new ZSTDDecoder();
    await decoder.init();
    const inNode = decompressWith(
      (bytes) => zstdDecompressSync(bytes),
      frame,
      content.length,
      prefix,
    );
    const inBrowser = decompressWith(
      (bytes, size) => decoder.decode(bytes, size),
      frame,
      content.length,
      prefix,
    );
    expect(Buffer.compare(inNode, content)).toBe(0);
    expect(Buffer.compare(inBrowser, content)).toBe(0);
  });
});

it('computes the upstream search mask of a name', () => {
  expect(nameMask('')).toEqual([0, 0, 0, 0]);
  expect(nameMask('A1')).toEqual(nameMask('a₁'));
  expect(nameMask('&lt;a')).toEqual(nameMask('<a'));
  expect(nameMask('ab')).not.toEqual(nameMask('ba'));
});

describe('icons that only the renderer changed', () => {
  const drawn = new Uint32Array(64 * 64).fill(0xff402820);

  it('counts one shade as the same picture', () => {
    expect(
      looksSame(
        drawn,
        drawn.map((pixel) => pixel + 0x010101),
      ),
    ).toBe(true);
    expect(
      looksSame(
        drawn,
        drawn.map((pixel) => pixel + 0x030303),
      ),
    ).toBe(false);
  });

  it('does not hide a small edit behind the average', () => {
    expect(looksSame(drawn, drawn.with(0, 0xff402850))).toBe(false);
  });
});

describe('one picture for moving items', () => {
  it('keeps the first moment of an item that only shimmers', () => {
    expect(chooseMoment([0.3, 0.31, 0.3, 0.32])).toBe(0);
    expect(chooseMoment([0, 0])).toBe(0);
  });

  it('replaces a first moment that shows the item edge-on', () => {
    expect(chooseMoment([0.12, 0.53, 0.4])).toBe(1);
  });

  it('tells a redrawn item from a moving one', () => {
    const plain = (red: number) => new Uint32Array(16).fill((0xff000000 | red) >>> 0);
    // Shimmers around one color, and later around another one.
    const redrawn = groupDrawings([100, 106, 103, 200, 205].map(plain)).groups;
    expect(new Set(redrawn.slice(0, 3)).size).toBe(1);
    expect(new Set(redrawn.slice(3)).size).toBe(1);
    expect(redrawn[0]).not.toBe(redrawn[3]);
    // Cycles through very different colors.
    expect(new Set(groupDrawings([0, 60, 110, 180, 250].map(plain)).groups).size).toBe(1);
  });

  it('ignores pixels that are almost transparent', () => {
    expect(visibleArea(Uint32Array.of(0, 0x10ffffff, 0x80ffffff, 0xff000000))).toBe(0.5);
  });
});

describe('calculated IDs', () => {
  const recipe = (id: string, extra: object) => ({ recipes: [{ id, ...extra }] });
  const entry = (goodsId: string, amount: number, slot = 0, probability = 1) => ({
    kind: goodsId.startsWith('f:') ? 'fluid' : 'item',
    goodsId,
    slot,
    amount,
    probability,
  });

  it('leaves out recipe IDs that follow from the recipe', () => {
    const published = recipe('r~_6FU3lseNySps-QmEcJArw==', {
      recipeTypeId: 'recipeType:gregtech:Assembler',
      inputs: [
        entry('i:gregtech:gt.blockmachines:1241', 1),
        entry('i:gregtech:gt.metaitem.01:1649', 1, 1),
        entry('f:gregtech:molten.styrenebutadienerubber', 36),
      ],
      outputs: [entry('i:gregtech:gt.blockmachines:1247', 1)],
      gt: { voltage: 7 },
    });
    const stored = dropCalculatedIds(published) as typeof published;
    expect(stored.recipes[0]).not.toHaveProperty('id');
    expect(JSON.stringify(restoreCalculatedIds(stored))).toBe(JSON.stringify(published));
  });

  it('leaves out the IDs of NEI pages, which published versions rely on', () => {
    const path = 'tests/fixtures/nei-page-ids/records.json';
    const records = JSON.parse(readFileSync(path, 'utf8')) as Array<{ id: string }>;
    const stored = dropCalculatedIds({ records }) as { records: object[] };
    for (const record of stored.records) expect(record).not.toHaveProperty('id');
    expect(restoreCalculatedIds(stored)).toEqual({ records });
  });

  it('keeps IDs that come out different', () => {
    const published = recipe('r~something-else', {
      recipeTypeId: 'recipeType:minecraft:Crafting%20(Shaped)',
      inputs: [entry('o:stickWood', 1)],
      outputs: [entry('i:minecraft:ladder:0', 3)],
      gt: null,
    });
    expect(dropCalculatedIds(published)).toStrictEqual(published);
    expect(restoreCalculatedIds(published)).toStrictEqual(published);
  });
});

describe('record order', () => {
  it('groups similar records and returns the published order', () => {
    const rows = ['a', 'B', 'c', 'D'].map((id, index) => ({ id, item: ids[index % 2]! }));
    const grouped = groupSimilarRecords({ records: rows }, goods.numbers) as { records: unknown };
    expect(grouped.records).toStrictEqual([rows[0], rows[2], rows[1], rows[3]]);
    expect(restoreRecordOrder(grouped)).toStrictEqual({ records: rows });
  });
});
