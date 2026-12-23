<script lang="ts">
  import FloatingTooltip from '../tooltips/FloatingTooltip.svelte';
  import { formatBytes } from '../ui/formatBytes';
  import type { VersionSizes } from './versionSizes';
  let {
    sizes,
    usage = 0,
    datasetIds,
    currentDatasetId,
  }: {
    sizes: VersionSizes;
    usage?: number;
    /** The versions in the order of the list below the bar. */
    datasetIds: string[];
    currentDatasetId?: string;
  } = $props();
  const own = $derived(
    datasetIds
      .map((id) => ({ id, bytes: sizes.versions[id]?.storedOwnBytes ?? 0 }))
      .filter(({ bytes }) => bytes > 0),
  );
  const ownBytes = $derived(own.reduce((total, { bytes }) => total + bytes, 0));
  const versionBytes = $derived(sizes.storedSharedBytes + ownBytes);
  const other = $derived(Math.max(sizes.otherBytes, usage - versionBytes));
  const parts = $derived(
    [
      { name: 'shared', label: 'Shared', bytes: sizes.storedSharedBytes },
      { name: 'own', label: 'Not shared', bytes: ownBytes },
      { name: 'other', label: 'Other', bytes: other },
    ].filter((part) => part.bytes > 0),
  );
  const total = $derived(versionBytes + other);

  const id = $props.id();
  let hovered = $state(false);
  let pinned = $state(false);
  let button = $state<HTMLButtonElement>();
  const anchor = $derived(hovered || pinned ? button?.getBoundingClientRect() : undefined);
</script>

<svelte:window
  onpointerdown={() => (pinned = false)}
  onkeydowncapture={(event) => {
    if (event.key === 'Escape' && (hovered || pinned)) {
      hovered = pinned = false;
      event.stopPropagation();
      event.preventDefault();
    }
  }}
/>

{#if total}
  <div class="storage-use">
    <p><data value={total}>{formatBytes(total)}</data> stored on this device</p>
    <div class="bar" aria-hidden="true">
      {#each parts as { name, bytes } (name)}{#each name === 'own' ? own : [{ id: name, bytes }] as piece (piece.id)}<span
            class={name}
            class:current={piece.id === currentDatasetId}
            style:flex-grow={piece.bytes}
          ></span>{/each}{/each}
    </div>
    <ul>
      {#each parts as { name, label, bytes } (name)}<li>
          <i class={name}></i>{#if name === 'shared'}<button
              type="button"
              aria-describedby={hovered || pinned ? id : undefined}
              bind:this={button}
              onpointerenter={(event) => (hovered = event.pointerType !== 'touch')}
              onpointerleave={() => (hovered = false)}
              onfocus={() => (pinned = true)}
              onblur={() => (pinned = false)}
              onclick={() => (pinned = true)}>{label}</button
            >{:else}{label}{/if}
          <data value={bytes}>{formatBytes(bytes)}</data>
        </li>{/each}
      {#if own.some((piece) => piece.id === currentDatasetId)}<li>
          <i class="selected"></i>Selected
        </li>{/if}
    </ul>
  </div>
{/if}

{#if anchor}
  <FloatingTooltip x={anchor.left} y={anchor.bottom}>
    <div {id} role="tooltip" class="minecraft-tooltip tip">
      More than one version uses this data. It’s stored once, so other versions need a smaller
      download.
    </div>
  </FloatingTooltip>
{/if}

<style>
  .storage-use {
    padding: var(--space-1) 0 10px;
    color: var(--color-text-subtle);
    font-size: var(--text-base);
  }
  p {
    margin: 0 0 6px;
  }
  .bar {
    display: flex;
    gap: 1px;
    height: 16px;
    border: 2px solid var(--color-bevel-light);
    background: var(--color-field);
  }
  .bar span {
    flex: 0 0 0;
    min-width: 1px;
  }
  .shared {
    background: var(--color-storage-shared);
  }
  .own {
    background: var(--color-storage-own);
  }
  .other {
    background: var(--color-storage-other);
  }
  .bar .current {
    min-width: 9px;
    box-shadow:
      inset 0 0 0 2px var(--color-selected),
      inset 0 0 0 3px var(--color-field);
  }
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 14px;
    margin: 6px 0 0;
    padding: 0;
    list-style: none;
  }
  button {
    padding: 0;
    border: 0;
    border-bottom: 1px dotted currentColor;
    background: none;
    color: inherit;
    font: inherit;
    cursor: help;
  }
  button:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }
  .tip {
    font-size: var(--text-base);
    line-height: 1.5;
  }
  i {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: 6px;
  }
  .selected {
    border: 2px solid var(--color-selected);
  }
</style>
