import { readFileSync } from 'node:fs';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { RECIPE_UI_SCALE } from '../src/lib/recipes/machineUi';
import { mutedValue, nativeInk } from '../src/lib/special/nativeInk';
import { nativePage } from '../src/lib/special/nativePages';
import art from '../src/lib/recipes/neiHandlerArt.json';
import NeiHandlerPage from '../src/lib/special/NeiHandlerPage.svelte';
import { specialCategory, type SpecialRecord } from '../src/lib/special/specialData';
import type { CatalogEntry } from '../src/lib/types';

interface NativePage {
  class: string;
  record: SpecialRecord;
  native: {
    height: number;
    slots: Array<{ role: string; x: number; y: number; tank?: true; goodsIds: string[] }>;
    texts: Array<{ text: string; x: number; y: number }>;
  };
}

const pages = JSON.parse(
  readFileSync('tests/fixtures/nei-layouts-v1/pages.json', 'utf8'),
) as Record<string, NativePage>;

function resolve(id: string): CatalogEntry {
  return {
    id,
    name: id,
    mod: '',
    kind: id.startsWith('f:') ? 'fluid' : 'item',
    tooltip: [],
    color: '',
    glyph: '',
  } as unknown as CatalogEntry;
}

/** Slots as [x, y, goods] in NEI pixels, in reading order. */
function drawnSlots(record: SpecialRecord): Array<[number, number, string]> {
  const { body } = render(NeiHandlerPage, {
    props: {
      record,
      category: specialCategory(record.category) ?? record.category,
      iconLabel: '',
      questLinksLoading: false,
      resolve,
      navigate: () => undefined,
    },
  });
  return [...body.matchAll(/<div[^>]*special-good-cell[^>]*>/g)].map(([tag]) => {
    const pixels = (side: string) =>
      Number(new RegExp(`${side}: ?(-?[\\d.]+)px`).exec(tag)?.[1]) / RECIPE_UI_SCALE;
    return [pixels('left'), pixels('top'), /data-goods-id="([^"]*)"/.exec(tag)?.[1] ?? ''];
  });
}

describe('special pages next to the NEI pages they copy', () => {
  it.each(Object.keys(pages))('%s', (category) => {
    const { record, native } = pages[category]!;
    const drawn = drawnSlots(record);
    // NEI positions the 16px sprite; its slot starts one pixel earlier. Tanks have no border.
    const expected = native.slots.map(({ x, y, tank }) => (tank ? [x, y] : [x - 1, y - 1]));
    const position = (slot: readonly unknown[]) =>
      `${Math.round(Number(slot[0]) * 100) / 100},${Math.round(Number(slot[1]) * 100) / 100}`;
    // NEI puts the trash drops of a loot bag on a second page. The record merges them.
    // The meteor page draws its info icons without slots of their own.
    if (['loot-bag', 'meteor-ritual'].includes(category)) drawn.length = expected.length;
    expect(drawn.map(position).sort()).toEqual(expected.map(position).sort());
  });

  it.each([
    'gt-ore-vein',
    'gt-small-ore',
    'loot-bag',
    'meteor-ritual',
    'mob-info',
    'blood-magic-alchemy',
    'blood-magic-altar',
    'blood-magic-calcinator',
    'tinkers-smeltery-melting',
  ])('prints the words of %s where NEI prints them', (category) => {
    const { record, native } = pages[category]!;
    const drawn = nativePage(record, resolve)!.texts.flatMap(({ text, value, y }) =>
      [text, ...(value ? [value, text + value] : [])].map(
        (part) => `${y} ${part.replace('*', '')}`,
      ),
    );
    const expected = native.texts
      // Ore names come from the catalog, which this test replaces.
      .filter(({ text }) => category !== 'gt-ore-vein' || !text.endsWith(' Ore'))
      .map(({ text, y }) => `${y} ${text.replace('*', '').replace(/§./g, '')}`);
    expect(drawn).toEqual(expect.arrayContaining(expected));
  });

  it('writes hot temperatures as the game does', () => {
    const { record } = pages['tinkers-smeltery-melting']!;
    const hot = { ...record, payload: { ...record.payload, temperature: 1000 } };
    expect(nativePage(hot, resolve)!.texts.map(({ text }) => text)).toEqual(['1,000 C']);
  });

  it('draws over art that the captured atlas holds', () => {
    for (const { record } of Object.values(pages)) {
      const key = nativePage(record, resolve)?.artKey;
      if (key) expect(Object.keys(art.handlers)).toContain(key);
    }
  });

  it('fills the mana bar from the recipe', () => {
    const { record } = pages['botania-mana-pool']!;
    const page = nativePage(record, resolve)!;
    expect(page.manaBar).toEqual({
      x: 32,
      y: 80,
      fill: Math.min(100, (record.payload as { mana: number }).mana / 100),
    });
  });
});

describe('the colors NEI draws page text in', () => {
  it.each([
    ['nei-fuel', 0x000000, '', undefined],
    ['nei-tconstruct.plugins.nei.RecipeHandlerToolMaterials', 0x404040, '', undefined],
    ['nei-net.bdew.neiaddons.forestry.bees.BeeBreedingHandler', 0xffffff, 'Common', undefined],
    ['nei-net.bdew.neiaddons.forestry.bees.BeeBreedingHandler', 0xffffff, '[9%]', 'warning'],
    ['nei-neicustomdiagram.diagramgroup.gregtech.lenses', 0xffffff, 'Acid', 'white'],
    ['nei-EnderIOSagMill', 0x808080, 'Luck', undefined],
    ['nei-buildcraft.compat.nei.RecipeHandlerAssemblyTable', 0x808080, '100000 RF', 'label'],
    ['mob-info', 0xff0000, 'Can spawn infernal', 'infernal'],
  ])('%s %i %s', (category, color, text, tone) => {
    expect(nativeInk(category, color, text)).toBe(tone);
  });

  it('mutes the values that the pack mutes', () => {
    expect(mutedValue('mob-info', 'Max health: 20.0')).toEqual(['Max health: ', '20.0']);
    expect(mutedValue('mob-info', 'Mod: Minecraft')).toEqual(['Mod: Minecraft']);
    expect(mutedValue('nei-fuel', 'Time: 1')).toEqual(['Time: 1']);
  });
});

describe('quest pages', () => {
  const goods = (count: number, name: string) =>
    Array.from({ length: count }, (_, index) => ({ goodsId: `i:${name}:${index}`, amount: 1 }));
  const quest = (needs: number, gives: number): SpecialRecord => ({
    id: 'quest:a',
    category: 'quest',
    title: 'A',
    inputs: goods(needs, 'need'),
    outputs: goods(gives, 'give'),
    payload: { questId: 'a', view: 'usages' },
  });
  it('puts needs and rewards in the grids of BetterQuesting', () => {
    const drawn = drawnSlots(quest(5, 4)).map(([x, y, id]) => [Math.round(x), Math.round(y), id]);
    expect(drawn).toEqual([
      [2, 28, 'i:need:0'],
      [20, 28, 'i:need:1'],
      [38, 28, 'i:need:2'],
      [56, 28, 'i:need:3'],
      [2, 46, 'i:need:4'],
      [92, 28, 'i:give:0'],
      [110, 28, 'i:give:1'],
      [128, 28, 'i:give:2'],
      [146, 28, 'i:give:3'],
    ]);
  });
  it('adds rows for quests the game cuts off', () => {
    expect(nativePage(quest(16, 16), resolve)!.height).toBe(105);
    const page = nativePage(quest(17, 1), resolve)!;
    expect(page.height).toBe(123);
    expect(page.pieces!.map(({ to }) => to[1])).toEqual([0, 100, 118]);
    expect(page.slots).toHaveLength(18);
  });
});
