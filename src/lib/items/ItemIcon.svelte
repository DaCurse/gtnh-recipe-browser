<script lang="ts">
  import { devicePixelRatio } from 'svelte/reactivity/window';
  import IconSkeleton from './IconSkeleton.svelte';
  import { iconSheetKey, loadIconSheet, readyIconSheet } from './iconCache';
  import type { CatalogEntry } from '../types';
  let {
    entry,
    size = 48,
    selected = false,
    bare = false,
    frame = true,
    renderScale = 1,
    spritePixels,
    unpadded = false,
  }: {
    entry: CatalogEntry;
    size?: number;
    selected?: boolean;
    bare?: boolean;
    frame?: boolean;
    /** Zoom of the surface the icon is on. */
    renderScale?: number;
    /** Exact icon size, for frames that do not follow the usual margins. */
    spritePixels?: number;
    unpadded?: boolean;
  } = $props();
  /** Every sheet is this wide, so its columns tell how large its icons are. */
  const SHEET_PIXELS = 1024;
  let loaded = $state.raw<{ key: string; url: string }>();
  const icon = $derived(entry.icon);
  const key = $derived(icon && iconSheetKey(icon));
  const url = $derived(icon && (loaded?.key === key ? loaded?.url : readyIconSheet(icon)));
  const spriteSize = $derived(
    spritePixels ??
      (unpadded ? size : Math.max(1, size - 2 * Math.round(size * (bare ? 0.075 : 1 / 18)))),
  );
  // Leaving out rows of pixels breaks thin lines; blending them keeps the shape.
  const shrunk = $derived(
    icon !== undefined &&
      spriteSize * renderScale * (devicePixelRatio.current ?? 1) < SHEET_PIXELS / icon.columns,
  );

  $effect(() => {
    if (!icon || !key || url) return;
    const current = key;
    let active = true;
    void loadIconSheet(icon).then(
      (value) => {
        if (active) loaded = { key: current, url: value };
      },
      () => {
        /* The skeleton stays while a sheet is unavailable. */
      },
    );
    return () => {
      active = false;
    };
  });
</script>

<div
  class:selected
  class:bare
  class:frameless={!frame}
  class:fluid-slot={entry.kind === 'fluid'}
  class="slot"
  style:width={`${size}px`}
  style:height={`${size}px`}
  aria-hidden="true"
>
  {#if icon && url}
    <div
      class="atlas-sprite"
      class:shrunk
      style:width={`${spriteSize}px`}
      style:height={`${spriteSize}px`}
      style:background-image={`url("${url}")`}
      style:background-size={`${icon.columns * 100}% ${icon.columns * 100}%`}
      style:background-position={`${((icon.index % icon.columns) * 100) / (icon.columns - 1)}% ${(Math.floor(icon.index / icon.columns) * 100) / (icon.columns - 1)}%`}
    ></div>
  {:else if icon}
    <IconSkeleton {size} />
  {:else}
    <div
      class:fluid={entry.kind === 'fluid'}
      class="sprite"
      style:width={`${spriteSize}px`}
      style:height={`${spriteSize}px`}
      style:--item-color={entry.color}
    >
      <span>{entry.glyph}</span>
    </div>
  {/if}
</div>

<style>
  .slot {
    flex: 0 0 auto;
    display: grid;
    place-items: center;
    box-sizing: border-box;
    background: url('/assets/machine-ui/slot-item.png') center/cover no-repeat;
    image-rendering: pixelated;
    border-radius: 0;
    transition:
      filter 0.15s,
      transform 0.15s;
  }
  .slot.fluid-slot {
    background-image: url('/assets/machine-ui/slot-fluid.png');
  }
  .slot.bare,
  .slot.frameless {
    background: none;
  }
  .bare .atlas-sprite,
  .bare .sprite {
    filter: var(
      --item-icon-shadow,
      drop-shadow(0 0 1px var(--neutral-92-a50)) drop-shadow(0 3px 3px var(--black-a73))
    );
  }
  .selected {
    filter: drop-shadow(0 0 4px var(--neutral-83));
    transform: translateY(-1px);
  }
  .sprite {
    display: grid;
    place-items: center;
    color: var(--item-color);
    font-family: system-ui;
    font-weight: 900;
    font-size: max(15px, 52%);
    line-height: 1;
    text-shadow:
      -1px -1px var(--white-a33),
      1px 1px var(--black-a80);
    filter: drop-shadow(1px 2px 0 var(--black-a53));
  }
  .atlas-sprite {
    background-repeat: no-repeat;
    image-rendering: pixelated;
  }
  .atlas-sprite.shrunk {
    image-rendering: auto;
  }
  .fluid {
    border-radius: var(--radius-md) var(--radius-md) var(--radius-lg) var(--radius-lg);
    background: color-mix(in srgb, var(--item-color) 65%, var(--neutral-35));
    color: var(--color-text);
  }
</style>
