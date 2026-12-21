import { describe, expect, it } from 'vitest';
import { nativeSlotGoods, nativeSlotPosition } from '../src/lib/special/neiPage';

describe('captured NEI handler slots', () => {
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
