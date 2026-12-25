<script lang="ts">
  import MobPreview from '../mobs/MobPreview.svelte';
  import FloatingTooltip from '../tooltips/FloatingTooltip.svelte';
  import type { InfoMob } from '../mobs/mobFormat';
  import { RECIPE_UI_SCALE } from '../recipes/machineUi';
  import type { SpecialRecord } from './specialData';

  // MobsInfo draws the entity in the frame at the left of its page and explains
  // its chances behind the icon below it.
  let { record }: { record: SpecialRecord } = $props();

  const { figure, portraitPng: portrait } = $derived(
    record.payload as { figure?: InfoMob; portraitPng?: string },
  );
  let hovered = $state(false);
  let focused = $state(false);
  let anchor = $state<DOMRect>();
  const id = $props.id();

  function show(event: FocusEvent | PointerEvent) {
    anchor = (event.currentTarget as HTMLElement).getBoundingClientRect();
    if (event.type === 'focus') focused = true;
    else hovered = true;
  }
</script>

<div class="header" style:--unit={`${RECIPE_UI_SCALE}px`}>
  {#if figure}<MobPreview mob={figure} name={record.title} />
  {:else if portrait}<img src={`data:image/png;base64,${portrait}`} alt={record.title} />{/if}
  <button
    type="button"
    class="chances"
    aria-label="How to read drop chances"
    aria-describedby={hovered || focused ? id : undefined}
    onpointerenter={show}
    onpointerleave={() => (hovered = false)}
    onfocus={show}
    onblur={() => (focused = false)}
    onkeydown={(event) => {
      if (event.key === 'Escape') hovered = focused = false;
    }}
  ></button>
</div>

{#if anchor && (hovered || focused)}
  <FloatingTooltip x={anchor.left} y={anchor.bottom}>
    <div {id} role="tooltip" class="minecraft-tooltip tip">
      <div>Drop chances and stack sizes are averages across possible outcomes.</div>
      <div>
        A listed 100% does not guarantee a drop. If 0, 1, and 2 items are equally likely, the
        average is one item per kill (100%).
      </div>
    </div>
  </FloatingTooltip>
{/if}

<style>
  img {
    position: absolute;
    left: calc(8 * var(--unit));
    top: calc(8 * var(--unit));
    width: calc(45 * var(--unit));
    height: calc(51 * var(--unit));
    object-fit: contain;
    image-rendering: pixelated;
  }
  .chances {
    position: absolute;
    left: calc(28 * var(--unit));
    top: calc(62 * var(--unit));
    width: calc(8 * var(--unit));
    height: calc(16 * var(--unit));
    padding: 0;
    border: 0;
    background: transparent;
    cursor: help;
  }
  .chances:focus-visible {
    outline: 2px solid var(--color-focus);
  }
  .tip {
    font-size: var(--text-base);
    line-height: 1.5;
  }
  .tip > div + div {
    margin-top: 6px;
  }
</style>
