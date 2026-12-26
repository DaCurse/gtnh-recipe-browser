import { describe, expect, it } from 'vitest';
import { goodsIdentityFromId } from '../src/lib/items/goodsIdentity';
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
