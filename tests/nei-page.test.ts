import { describe, expect, it } from 'vitest';
import { nativePage } from '../src/lib/special/nativePages';
import { nativeSlotGoods, nativeSlotPosition, spaceAbove } from '../src/lib/special/neiPage';
import type { SpecialRecord } from '../src/lib/special/specialData';

const page = (artKey: string, payload: object) =>
  nativePage(
    {
      id: 'page',
      category: 'nei-page',
      title: '',
      goodsIds: [],
      payload: { artKey, width: 166, height: 84, slots: [], texts: [], ...payload },
    } as unknown as SpecialRecord,
    () => undefined,
  )!;

describe('backgrounds that depend on the recipe', () => {
  const bees = 'net.bdew.neiaddons.forestry.bees.BeeProduceHandler|Bee Produce';

  it('repeats the produce slots for every row of products', () => {
    const bottom = (height: number, spec: number) =>
      page(bees, { height, texts: [{ text: 'Spec:', x: 95, y: spec, color: 0 }] }).pieces!;
    const short = bottom(84, 40);
    const tall = bottom(84 + 27 * 2, 40 + 27);
    const slotRows = (pieces: typeof short) =>
      pieces.filter(({ from }) => from[0] === 90 && from[3] >= 26).map(({ to }) => to[1]);
    expect(slotRows(short)).toEqual([7, 35]);
    expect(slotRows(tall)).toEqual([7, 34, 62, 89]);
  });

  it('shows all slots of tabs that share their name', () => {
    const nasa = page('nasa|Workbench', {
      slotPositions: [
        [9, 5],
        [27, 5],
      ],
    });
    expect(nasa.artKey).toBeUndefined();
    expect(nasa.grids).toEqual([
      { x: 8, y: 4, columns: 1, rows: 1 },
      { x: 26, y: 4, columns: 1, rows: 1 },
    ]);
  });

  it('leaves room for slots that the game draws above the page', () => {
    const slot = (y: number) => ({ x: 9, y, goodsIds: ['i:a:b:0'], amounts: [1] });
    expect(spaceAbove(page('x|y', { slots: [slot(5), slot(-6)] }))).toBe(7);
    expect(spaceAbove(page('nasa|Workbench', { slotPositions: [[9, -2]] }))).toBe(3);
    expect(spaceAbove(page('x|y', { slots: [slot(5)] }))).toBe(0);
    const cargo = 'micdoodle8.mods.galacticraft.planets.mars.nei.CargoRocketRecipeHandler|x';
    expect(page(cargo, { slots: [slot(5), slot(-6)] }).grids).toEqual([
      { x: 8, y: -7, columns: 1, rows: 1 },
    ]);
  });

  it('repeats what a power bar says on a slot, for touch', () => {
    const gauge = { x: 0, y: 0, width: 8, height: 60, level: 1, note: '100 RF' };
    const slot = { x: 9, y: 5, goodsIds: ['i:a:b:0'], amounts: [1] };
    expect(page('x|y', { gauges: [gauge], slots: [slot] }).slots[0]!.goods).toMatchObject({
      goodsId: 'i:a:b:0',
      tooltipNotes: ['100 RF'],
    });
  });
});

describe('ore pages', () => {
  const smallOre = (known: string[]) =>
    nativePage(
      {
        id: 'ore',
        category: 'gt-small-ore',
        title: 'Titanium',
        goodsIds: [],
        payload: {
          material: 'Titanium',
          representativeOres: ['i:ore:small:0'],
          oreBlocks: ['i:ore:mars:0', 'i:ore:venus:0'],
          dropSlots: [['i:dust:titanium:0'], ['i:dust:missing:0']],
        },
      } as unknown as SpecialRecord,
      (id) => (known.includes(id) ? ({ id, name: id, kind: 'item' } as never) : undefined),
    )!.slots.map(({ goodsIds }) => goodsIds);

  it('leaves out blocks and drops the pack does not hold', () => {
    expect(smallOre(['i:ore:small:0', 'i:ore:venus:0', 'i:dust:titanium:0'])).toEqual([
      ['i:ore:venus:0'],
      ['i:dust:titanium:0'],
    ]);
  });

  it('shows the small ore itself when none of its blocks are known', () => {
    expect(smallOre(['i:ore:small:0'])).toEqual([['i:ore:small:0']]);
  });
});

describe('captured NEI handler slots', () => {
  it('fills a tank as far as its fluid reaches', () => {
    const tank = { x: 0, y: 0, tank: true as const, width: 16, height: 58, capacity: 10_000 };
    const levels = (...amounts: number[]) =>
      nativeSlotPosition({ ...tank, goodsIds: amounts.map(() => 'f:oil'), amounts }).fluidLevels;
    expect(levels(10_000, 5_000, 1, 0)).toEqual([58, 29, 1, 0]);
  });

  it('prints no number on an empty stack', () => {
    expect(
      nativeSlotGoods({ x: 0, y: 0, goodsIds: ['i:a:b:0', 'f:oil'], amounts: [0, 0] })
        .alternativeAmounts,
    ).toEqual([1, 0]);
  });

  it('places a Fuel sprite inside its slot and retains each cycling amount', () => {
    const slot = {
      x: 51,
      y: 42,
      goodsIds: ['i:minecraft:planks:0', 'i:minecraft:stick:0'],
      amounts: [1, 2],
    };
    expect(nativeSlotPosition(slot)).toEqual({ pos: [50, 41] });
    expect(nativeSlotGoods(slot)).toEqual({
      goodsId: slot.goodsIds[0],
      alternatives: slot.goodsIds,
      alternativeAmounts: [1, 2],
    });
  });

  it('keeps the captured origin and fill area for a fluid tank', () => {
    const slot = {
      x: 8,
      y: 12,
      tank: true as const,
      width: 14,
      height: 48,
      goodsIds: ['f:minecraft:water'],
      amounts: [1000],
    };
    expect(nativeSlotPosition(slot)).toEqual({ pos: [8, 12], fluidRegion: [14, 48] });
    expect(nativeSlotGoods(slot).alternatives).toBeUndefined();
    expect(nativeSlotGoods(slot).alternativeAmounts).toEqual([1000]);
  });
});
