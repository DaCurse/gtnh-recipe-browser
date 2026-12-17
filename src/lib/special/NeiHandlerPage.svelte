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
    texts: Array<{ text: string; x: number; y: number; shadow: boolean }>;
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
</style>
