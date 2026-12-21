import type { UiSlot } from '../recipes/machineUi';
import type { SpecialGoods } from './specialData';

export interface NeiPage {
  artKey: string;
  width: number;
  height: number;
  slots: Array<
    {
      x: number;
      y: number;
      goodsIds: string[];
      amounts: number[];
    } & ({ tank: true; width: number; height: number } | { tank?: false })
  >;
  texts: Array<{ text: string; x: number; y: number; color: number; shadow: boolean }>;
}

export function nativeSlotPosition(
  slot: NeiPage['slots'][number],
): UiSlot & { fluidRegion?: [number, number] } {
  // NEI positions the sprite one pixel inside the slot. Tanks use their exact fill bounds.
  return slot.tank
    ? { pos: [slot.x, slot.y], fluidRegion: [slot.width, slot.height] }
    : { pos: [slot.x - 1, slot.y - 1] };
}

export function nativeSlotGoods(slot: NeiPage['slots'][number]): SpecialGoods {
  return {
    goodsId: slot.goodsIds[0]!,
    alternatives: slot.goodsIds.length > 1 ? slot.goodsIds : undefined,
    alternativeAmounts: slot.amounts,
  };
}
