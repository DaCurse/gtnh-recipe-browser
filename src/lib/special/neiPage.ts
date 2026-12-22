import type { ComponentProps, Snippet } from 'svelte';
import type SpecialGoodsView from './SpecialGoods.svelte';
import type { UiSlot } from '../recipes/machineUi';
import type { SpecialGoods } from './specialData';

/** One page as NEI draws it, in GUI pixels from the page's top left corner. */
export interface NeiPage {
  /** Background in the captured handler art, optionally only its top part. */
  artKey?: string;
  artHeight?: number;
  /** Background image of the page's own, in machine-ui assets. */
  background?: string;
  width: number;
  height: number;
  /** Slot backgrounds of handlers whose row count depends on the recipe. */
  grids?: Array<{ x: number; y: number; columns: number; rows: number }>;
  /** Botania's mana bar, filled from 0 to 100. */
  manaBar?: { x: number; y: number; fill: number };
  /** NEI prints the drop chance on the slot. Other pages keep it in the tooltip. */
  showChance?: boolean;
  slots: Array<
    {
      x: number;
      y: number;
      goodsIds: string[];
      amounts: number[];
      /** Browser facts about the stack, such as its chance or ore dictionary. */
      goods?: SpecialGoods;
    } & ({ tank: true; width: number; height: number } | { tank?: false })
  >;
  texts: Array<{
    text: string;
    x: number;
    y: number;
    /** Ink of captured text. Other text uses the panel's own colors. */
    color?: number;
    shadow?: boolean;
    align?: 'center';
    /** NEI's narrow font, wrapped within the page. */
    small?: boolean;
    /** The handler squeezes a longer line into this width. */
    fit?: number;
    muted?: boolean;
    /** Muted text that follows a label, as in "Height: 60-180". */
    value?: string;
    /** Replaced by a link to this quest when its questbook is available. */
    questId?: string;
  }>;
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
  return (
    slot.goods ?? {
      goodsId: slot.goodsIds[0]!,
      alternatives: slot.goodsIds.length > 1 ? slot.goodsIds : undefined,
      alternativeAmounts: slot.amounts,
    }
  );
}

export type RenderSlots = Snippet<
  [Omit<ComponentProps<typeof SpecialGoodsView>, 'resolve' | 'navigate'>]
>;
