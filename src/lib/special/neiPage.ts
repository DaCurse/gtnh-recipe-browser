import researchIcons from './researchIcons.json';
import type { ComponentProps, Snippet } from 'svelte';
import type SpecialGoodsView from './SpecialGoods.svelte';
import type { UiSlot } from '../recipes/machineUi';
import type { SpecialGoods } from './specialData';

/** One page as NEI draws it, in GUI pixels from the page's top left corner. */
export interface NeiPage {
  /** Background in the captured handler art, optionally only its top part. */
  artKey?: string;
  artHeight?: number;
  /** Ink made for the light theme, drawn light instead. Faint ink is thickened as well. */
  inkArt?: 'faint' | 'solid';
  /**
   * Parts of the handler art and where this page draws them, for handlers that
   * assemble their background from the recipe. Replaces the whole picture.
   */
  pieces?: Array<{ from: [number, number, number, number]; to: [number, number] }>;
  /** The thin engraved line GTNEIOrePlugin draws around its pages. */
  framed?: boolean;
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
  /** Title of a list to choose from where a slot has alternatives, instead of the one it shows. */
  picker?: string;
  slots: Array<
    {
      x: number;
      y: number;
      goodsIds: string[];
      amounts: number[];
      /** Browser facts about the stack, such as its chance or ore dictionary. */
      goods?: SpecialGoods;
    } & (
      | {
          tank: true;
          width: number;
          height: number;
          /** Amount that fills the tank. Without it the fluid covers the whole area. */
          capacity?: number;
          fromTop?: boolean;
        }
      | { tank?: false }
    )
  >;
  texts: Array<{
    text: string;
    x: number;
    y: number;
    /** Ink of captured text. Other text uses the panel's own colors. */
    color?: number;
    shadow?: boolean;
    /** Size of a label the handler shrinks. */
    scale?: number;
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
  /** Lines between slots, such as the branches of a breeding tree. */
  lines?: Array<{ points: [number, number, number, number]; color: number }>;
  /** Power bars, filled from 0 to 1. */
  gauges?: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    level: number;
    note: string;
  }>;
  /** A link to a quest: its name, centered at a height. */
  quest?: { id: string; nameY: number };
  /** Icons outside the slots, such as the research a recipe needs. */
  icons?: Array<{
    goodsId: string;
    /** The game's own picture, when it draws one instead of the item. */
    texture?: string;
    x: number;
    y: number;
    size: number;
    notes: string[];
  }>;
}

/** Height of a tank's fluid. A tank that holds anything shows at least one pixel of it. */
function fluidLevel(amount: number, capacity: number, height: number): number {
  if (amount <= 0) return 0;
  return Math.max(1, Math.min(height, Math.floor((amount * height) / capacity)));
}

export function nativeSlotPosition(
  slot: NeiPage['slots'][number],
): UiSlot & { fluidRegion?: [number, number]; fluidLevels?: number[]; fromTop?: boolean } {
  // NEI positions the sprite one pixel inside the slot. Tanks use their exact fill bounds.
  return slot.tank
    ? {
        pos: [slot.x, slot.y],
        fluidRegion: [slot.width, slot.height],
        fluidLevels: slot.capacity
          ? slot.amounts.map((amount) => fluidLevel(amount, slot.capacity!, slot.height))
          : undefined,
        fromTop: slot.fromTop,
      }
    : { pos: [slot.x - 1, slot.y - 1] };
}

/** How far a page reaches above its top edge. NEI draws there, but a scrolling box cuts it off. */
export function spaceAbove({ slots, grids = [], icons = [], texts }: NeiPage): number {
  const tops = [
    ...slots.map((slot) => nativeSlotPosition(slot).pos[1]),
    ...[...grids, ...icons, ...texts].map(({ y }) => y),
  ];
  return tops.reduce((space, y) => Math.max(space, -y), 0);
}

export function nativeSlotGoods(slot: NeiPage['slots'][number]): SpecialGoods {
  return (
    slot.goods ?? {
      goodsId: slot.goodsIds[0]!,
      alternatives: slot.goodsIds.length > 1 ? slot.goodsIds : undefined,
      // NEI prints no number on an item stack of zero.
      alternativeAmounts: slot.amounts.map((amount, index) =>
        slot.goodsIds[index]?.startsWith('f:') ? amount : amount || 1,
      ),
    }
  );
}

/** Icons behave like slots: they open their item and explain themselves in a tooltip. */
export function nativeIcon(icon: NonNullable<NeiPage['icons']>[number]) {
  const index = icon.texture ? researchIcons.icons.indexOf(icon.texture) : -1;
  return {
    goods: { goodsId: icon.goodsId, tooltipNotes: icon.notes } satisfies SpecialGoods,
    position: {
      pos: [icon.x, icon.y] as [number, number],
      iconSize: icon.size,
      picture:
        index < 0
          ? undefined
          : { sheet: researchIcons.sheet, index, count: researchIcons.icons.length },
    },
  };
}

export type RenderSlots = Snippet<
  [Omit<ComponentProps<typeof SpecialGoodsView>, 'resolve' | 'navigate'>]
>;
