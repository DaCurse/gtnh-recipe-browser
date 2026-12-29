import { describe, expect, it } from 'vitest';
import { resolveConstraints, resolveItemId } from '../src/lib/items/itemSpellings';

const pickaxe = 'i:Avaritia:Infinity_Pickaxe:0';
const first = `${pickaxe}:a38674ad326bfd361d1f80549c18af96ce2a6d81`;
const second = `${pickaxe}:353e68c0c0bba217e5e5fb82378f6679f77949db`;

describe('links to items that older datasets listed twice', () => {
  it('opens the copy the dataset kept, whichever it is', async () => {
    expect(await resolveItemId(first, new Map([[second, {}]]))).toBe(second);
    expect(await resolveItemId(second, new Map([[first, {}]]))).toBe(first);
  });

  it('keeps an ID the dataset still has', async () => {
    const both = new Map([
      [first, {}],
      [second, {}],
    ]);
    expect(await resolveItemId(second, both)).toBe(second);
  });

  it('updates a saved recipe search without touching one that is current', async () => {
    const goods = new Map([
      [first, {}],
      ['i:a:b:0', {}],
    ]);
    const old = { inputs: [second, 'i:a:b:0', first], outputs: [] };
    expect(await resolveConstraints(old, goods)).toEqual({
      inputs: [first, 'i:a:b:0'],
      outputs: [],
    });
    expect(await resolveConstraints({ inputs: [], outputs: [], through: second }, goods)).toEqual({
      inputs: [],
      outputs: [],
      through: first,
    });
    const current = { inputs: ['i:a:b:0'], outputs: [first] };
    expect(await resolveConstraints(current, goods)).toBe(current);
  });

  it('never opens another item', async () => {
    const unknown = `${pickaxe}:${'0'.repeat(40)}`;
    expect(await resolveItemId(unknown, new Map([[first, {}]]))).toBe(unknown);
    const other = second.replace('Infinity_Pickaxe', 'Infinity_Axe');
    expect(await resolveItemId(first, new Map([[other, {}]]))).toBe(first);
    expect(await resolveItemId('f:water:water', new Map())).toBe('f:water:water');
  });
});
