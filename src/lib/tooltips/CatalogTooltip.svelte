<script lang="ts">
  import { blockColors, blockColorPalette } from '../search/blockColors';
  import { oreDictionaryName } from '../items/oreDictionaryName';
  import MinecraftText from '../ui/MinecraftText.svelte';
  import NbtTree from '../items/NbtTree.svelte';
  import { keyboardModifiers } from '../ui/keyboardModifiers.svelte';
  import type { CatalogEntry } from '../types';

  let {
    entry,
    action,
    notes,
    colorScores,
  }: {
    entry: CatalogEntry;
    action?: string | string[];
    /** Additional lines supplied by a specialized view, optionally with Minecraft formatting. */
    notes?: readonly string[];
    colorScores?: string;
  } = $props();

  const oreNames = $derived((entry.oreDictionaryIds ?? []).map(oreDictionaryName));

  const visibleColors = $derived(
    blockColors.flatMap((color, index) => {
      const score = Number.parseInt(colorScores?.[index] ?? '0', 16);
      return score > 0
        ? [{ color, dye: blockColorPalette[index]!, percent: Math.round((score / 15) * 100) }]
        : [];
    }),
  );
</script>

<div
  class="minecraft-tooltip"
  class:compact={entry.tooltipLayout === 'compact'}
  role="group"
  aria-label={`${entry.name} tooltip`}
>
  <div class="tooltip-header">
    <MinecraftText lines={entry.formattedName} raw={entry.rawName} fallback={entry.name} />
  </div>
  {#if oreNames.length}
    <div class="tooltip-keys" class:held={keyboardModifiers.ctrl}>[ctrl]</div>
  {/if}
  <div class="tooltip-debug">{entry.id}</div>
  {#if entry.formula || entry.rawTooltip || entry.formattedTooltip?.length || entry.tooltip.length}
    <div class="tooltip-text">
      {#if entry.formula}<span class="tooltip-formula">{entry.formula}</span>{/if}
      <MinecraftText
        lines={entry.formattedTooltip}
        raw={entry.rawTooltip}
        fallback={entry.tooltip}
      />
    </div>
  {/if}
  {#if visibleColors.length}
    <div class="tooltip-colors" aria-label="Block color scores">
      {#each visibleColors as { color, dye, percent } (color)}
        <span class="color-score" style:--dye={`#${dye.toString(16).padStart(6, '0')}`}>
          {color}
          {percent}%
        </span>
      {/each}
    </div>
  {/if}
  {#if notes?.length}
    <div class="tooltip-notes">
      {#each notes as note, index (`${index}:${note}`)}
        <div><MinecraftText text={note} inline /></div>
      {/each}
    </div>
  {/if}
  {#if keyboardModifiers.shift && entry.showNbt && entry.nbt}<NbtTree source={entry.nbt} />{/if}
  {#if keyboardModifiers.ctrl && oreNames.length}
    <!-- Wording and colors of the pack's own tooltips (Chromatic Tooltips). -->
    <div class="tooltip-ore-dictionaries">
      <MinecraftText
        text={['§7Ore Dictionary Names:', ...oreNames.map((name) => `§8 - §e${name}`)].join('\n')}
      />
    </div>
  {/if}
  <div class="tooltip-mod">{entry.mod}</div>
  {#if action}
    <div class="tooltip-action">
      <MinecraftText fallback={action} />
    </div>
  {/if}
</div>

<style>
  .tooltip-colors {
    display: flex;
    flex-wrap: wrap;
    column-gap: 4px;
    margin-top: 4px;
    font:
      14px/1.4 Minecraft,
      monospace;
    text-shadow: 1px 1px var(--mc-text-shadow);
  }
  .color-score {
    color: color-mix(in srgb, var(--dye) 72%, white);
    white-space: nowrap;
  }
  .color-score:not(:last-child)::after {
    content: ' ·';
    color: var(--mauve-70);
  }
  .tooltip-notes {
    margin-top: 4px;
    color: var(--mc-e);
    font:
      18px/24px Minecraft,
      monospace;
    text-shadow: 2px 2px var(--mc-text-shadow);
    overflow-wrap: anywhere;
  }
  .tooltip-ore-dictionaries {
    margin-top: 4px;
    font:
      18px/24px Minecraft,
      monospace;
    text-shadow: 2px 2px var(--mc-text-shadow);
    overflow-wrap: anywhere;
  }
  .tooltip-keys {
    color: var(--mc-8);
  }
  /* No Ctrl key to hold on phones and tablets. */
  @media (hover: none) {
    .tooltip-keys {
      display: none;
    }
  }
  .tooltip-keys.held {
    color: var(--mc-6);
  }
  .minecraft-tooltip.compact .tooltip-debug,
  .minecraft-tooltip.compact .tooltip-mod {
    display: none;
  }
</style>
