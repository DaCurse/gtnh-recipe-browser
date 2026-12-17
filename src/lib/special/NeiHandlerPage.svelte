<script lang="ts">
  import { machineUiAsset, RECIPE_UI_SCALE as scale, type UiSlot } from '../recipes/machineUi';
  import art from '../recipes/neiHandlerArt.json';
  import MinecraftText from '../ui/MinecraftText.svelte';
  import SpecialGoods from './SpecialGoods.svelte';
  import type { SpecialRecord, SpecialResolver } from './specialData';
  import type { RecipeView } from '../types';

  interface Page {
    artKey: string;
    width: number;
    height: number;
    slots: Array<{
      x: number;
      y: number;
      tank?: boolean;
      width: number;
      height: number;
      goodsIds: string[];
      amounts: number[];
    }>;
    texts: Array<{ text: string; x: number; y: number; color: number; shadow: boolean }>;
  }

  let {
    record,
    resolve,
    navigate,
  }: {
    record: SpecialRecord;
    resolve: SpecialResolver;
    navigate: (id: string, view: RecipeView) => void;
  } = $props();

  const crops: Record<string, number[]> = art.handlers;
  const page = $derived(record.payload as unknown as Page);
  const crop = $derived(crops[page.artKey]);
  const goods = $derived(
    page.slots.map((slot) => ({
      goodsId: slot.goodsIds[0]!,
      alternatives: slot.goodsIds,
      amount: slot.amounts[0],
    })),
  );
  const positions = $derived(
    page.slots.map((slot): UiSlot & { fluidRegion?: [number, number] } => ({
      pos: slot.tank ? [slot.x, slot.y] : [slot.x - 1, slot.y - 1],
      fluidRegion: slot.tank ? [slot.width, slot.height] : undefined,
    })),
  );
</script>

<div class="scroll">
  <div
    class="stage"
    style:width={page.width * scale + 'px'}
    style:height={page.height * scale + 'px'}
  >
    {#if crop}
      <div
        class="art"
        style:background-image={'url("' + machineUiAsset(art.atlas) + '")'}
        style:background-size={art.width * scale + 'px ' + art.height * scale + 'px'}
        style:background-position={-crop[0]! * scale + 'px ' + -crop[1]! * scale + 'px'}
        style:width={crop[2]! * scale + 'px'}
        style:height={crop[3]! * scale + 'px'}
      ></div>
    {/if}
    {#each page.texts as line, index (index)}
      <span
        data-ink={line.color}
        class:shadow={line.shadow}
        style:left={line.x * scale + 'px'}
        style:top={line.y * scale + 'px'}
        style:font-size={8 * scale + 'px'}
      >
        <MinecraftText text={line.text} inline />
      </span>
    {/each}
    {#if goods.length}
      <SpecialGoods
        {goods}
        {positions}
        {resolve}
        {navigate}
        hideLabels
        nativeBackground
        pageSize={goods.length}
      />
    {/if}
  </div>
</div>

<style>
  .scroll {
    max-width: 100%;
    overflow: auto;
  }
  .stage {
    position: relative;
    margin: auto;
  }
  .art {
    position: absolute;
    image-rendering: pixelated;
  }
  span {
    position: absolute;
    font-family: Minecraft, monospace;
    white-space: pre;
    line-height: 1;
    color: var(--recipe-text);
  }
  .shadow {
    text-shadow: var(--recipe-shadow);
  }
  span[data-ink='0'] {
    color: var(--black);
  }
  span[data-ink='65280'] {
    color: var(--color-nei-decay-value);
  }
  span[data-ink='2105376'] {
    color: var(--color-nei-decay-label);
  }
  span[data-ink='3158064'] {
    color: var(--color-nei-vein-label);
  }
  span[data-ink='3615261'] {
    color: var(--color-nei-coke-oven);
  }
  span[data-ink='4210752'] {
    color: var(--color-nei-panel-label);
  }
  span[data-ink='8421504'] {
    color: var(--color-nei-assembly-label);
  }
  span[data-ink='8453920'] {
    color: var(--color-nei-enchantment);
  }
  span[data-ink='10066329'] {
    color: var(--color-nei-bee-label);
  }
  span[data-ink='11206656'] {
    color: var(--color-nei-arcane-cost);
  }
  span[data-ink='12566463'] {
    color: var(--neutral-80);
  }
  span[data-ink='12984640'] {
    color: var(--color-nei-bee-warning);
  }
  span[data-ink='16711680'] {
    color: var(--red-63);
  }
  span[data-ink='16759210'] {
    color: var(--color-nei-loot-label);
  }
  span[data-ink='16776960'] {
    color: var(--color-nei-diagram-label);
  }
  span[data-ink='16777215'] {
    color: var(--white);
  }
</style>
