import { readFileSync } from 'node:fs';
import { constants, inflateSync, zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import { ZSTDDecoder } from 'zstddec';
import { describe, expect, it } from 'vitest';
import { dropCalculatedIds, restoreCalculatedIds } from '../tools/shared-store/calculatedIds';
import { groupSimilarRecords, restoreRecordOrder } from '../tools/shared-store/recordOrder';
import { decodeColumns, encodeColumns } from '../tools/shared-store/columns';
import {
  chooseIconReferences,
  decodeIconPack,
  encodeIconPack,
} from '../tools/shared-store/iconCodec';
import { iconSheetPng } from '../tools/shared-store/iconSheet';
import { nameMask } from '../tools/shared-store/searchMasks';
import { chooseMoment, groupDrawings, visibleArea } from '../tools/shared-store/stills';
import { decompressWith } from '../tools/shared-store/zstd';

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

describe('icon packs', () => {
  const size = 32;
  const icons = Array.from({ length: 9 }, (_, icon) =>
    Uint32Array.from({ length: size * size }, (_, pixel) => {
      const x = pixel % size;
      const y = Math.floor(pixel / size);
      if (Math.hypot(x - 16, y - 16) > 12) return 0;
      const alpha = icon === 4 ? 100 + x : 255;
      return ((alpha << 24) | ((x * 8) << 16) | ((y * 7) << 8) | (icon * 20)) >>> 0;
    }),
  );

  it('returns every pixel', () => {
    const pack = encodeIconPack(icons, chooseIconReferences(icons), size);
    expect(decodeIconPack(pack, size)).toEqual(icons);
  });

  it('makes a PNG with the same pixels', async () => {
    const png = Buffer.from(await iconSheetPng(icons, size).arrayBuffer());
    const start = png.indexOf('IDAT') + 4;
    const pixels = inflateSync(png.subarray(start, start + png.readUInt32BE(start - 8)));
    const stride = 8 * size * 4 + 1;
    expect(pixels.length).toBe(stride * size * 2);
    // The last icon is the first of the second row.
    const row = pixels.subarray((size + 16) * stride + 1, (size + 16) * stride + 1 + size * 4);
    expect([...new Uint32Array(Uint8Array.from(row).buffer)]).toEqual([
      ...icons[8]!.subarray(16 * size, 17 * size),
    ]);
  });
});

it('computes the upstream search mask of a name', () => {
  expect(nameMask('')).toEqual([0, 0, 0, 0]);
  expect(nameMask('A1')).toEqual(nameMask('a₁'));
  expect(nameMask('&lt;a')).toEqual(nameMask('<a'));
  expect(nameMask('ab')).not.toEqual(nameMask('ba'));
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
    const redrawn = groupDrawings([100, 106, 103, 200, 205].map(plain));
    expect(new Set(redrawn.slice(0, 3)).size).toBe(1);
    expect(new Set(redrawn.slice(3)).size).toBe(1);
    expect(redrawn[0]).not.toBe(redrawn[3]);
    // Cycles through very different colors.
    expect(new Set(groupDrawings([0, 60, 110, 180, 250].map(plain))).size).toBe(1);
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
    expect(restoreCalculatedIds(stored, () => false)).toStrictEqual({ recipes: [] });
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
