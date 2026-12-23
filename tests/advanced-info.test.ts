import { describe, expect, it } from 'vitest';
import { goodsIdentityFromId } from '../src/lib/items/goodsIdentity';
import { markSubtypes } from '../src/lib/catalog/itemSubtypes';
import type { CatalogEntry } from '../src/lib/types';
import { readWornItems } from '../tools/data-export/worn-items';
import { gameNumber, registryName } from '../src/lib/tooltips/advancedInfo';

const entry = (id: string, numericId?: number, hasSubtypes?: boolean) => ({
  id,
  ...goodsIdentityFromId(id),
  numericId,
  hasSubtypes,
});

describe('what the game adds to tooltips with F3+H', () => {
  it('pads the number to four digits and adds the metadata of items that have variants', () => {
    expect(gameNumber(entry('i:minecraft:apple:0', 260))).toBe('#0260');
    expect(gameNumber(entry('i:minecraft:wool:0', 35, true))).toBe('#0035/0');
    expect(gameNumber(entry('i:minecraft:wool:14', 35, true))).toBe('#0035/14');
    expect(gameNumber(entry('i:gregtech:gt.metaitem.01:11032', 12345))).toBe('#12345/11032');
    expect(gameNumber(entry('f:minecraft:water', 1))).toBe('#0001');
  });
  it('leaves out metadata that is only wear', () => {
    expect(gameNumber(entry('i:minecraft:iron_pickaxe:249', 257, false))).toBe('#0257');
  });
  it('marks items by whether their metadata tells them apart', async () => {
    const items = [
      'i:minecraft:wool:0',
      'i:minecraft:wool:14',
      'i:minecraft:iron_pickaxe:0',
      'i:minecraft:iron_pickaxe:249',
      'i:minecraft:apple:0',
      'i:minecraft:apple:32767',
      'f:minecraft:water',
    ].map((id) => ({ ...entry(id), name: id, tooltip: [], color: '', glyph: '' }) as CatalogEntry);
    await markSubtypes(items);
    expect(items.map(({ hasSubtypes }) => hasSubtypes)).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
      undefined,
    ]);
  });
  it('reads worn items from the game export', async () => {
    const row = (name: string, damage: number, max: number, text: string) =>
      `INSERT INTO ITEM VALUES('i~${name}','item/a.png','${name}',${damage},257,'${text}',${max},1,'minecraft',NULL,'','x')`;
    async function* script() {
      yield 'CREATE MEMORY TABLE PUBLIC.ITEM(ID)';
      yield row('iron_pickaxe', 0, 250, 'Iron Pickaxe');
      yield row('iron_pickaxe', 249, 250, "Thief''s, Pickaxe");
      yield row('stone_axe', 0, 131, 'Stone Axe');
      yield row('wool', 14, 0, 'Red Wool');
    }
    expect(await readWornItems(script())).toEqual(['minecraft:iron_pickaxe']);
    await expect(readWornItems((async function* () {})())).rejects.toThrow('lists no items');
  });
  it('leaves the number out where there is none', () => {
    expect(gameNumber(entry('i:minecraft:apple:0'))).toBe('');
    expect(gameNumber(entry('f:gregtech:unknown', 0))).toBe('');
  });
  it('names the item without the prefix, metadata and data hash of our own ids', () => {
    expect(registryName(entry('i:gregtech:gt.metaitem.01:11032'))).toBe('gregtech:gt.metaitem.01');
    expect(registryName(entry(`i:minecraft:potion:0:${'a'.repeat(40)}`))).toBe('minecraft:potion');
    expect(registryName(entry('f:minecraft:water'))).toBe('minecraft:water');
    expect(registryName({ id: 'o:ingotIron', kind: 'item', mod: 'x', internalName: 'y' })).toBe('');
  });
});
