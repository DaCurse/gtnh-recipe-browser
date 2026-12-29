<script lang="ts">
  import type { Snippet } from 'svelte';
  import FloatingTooltip from '../tooltips/FloatingTooltip.svelte';
  /** A term that explains itself in a tooltip, on hover, focus or tap. */
  let {
    label,
    icon = false,
    children,
  }: {
    label: string;
    /** Shows an "i" in place of the label. */
    icon?: boolean;
    children: Snippet;
  } = $props();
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

<button
  type="button"
  class:icon
  aria-label={icon ? label : undefined}
  aria-describedby={anchor ? id : undefined}
  bind:this={button}
  onpointerenter={(event) => (hovered = event.pointerType !== 'touch')}
  onpointerleave={() => (hovered = false)}
  onfocus={() => (pinned = true)}
  onblur={() => (pinned = false)}
  onclick={() => (pinned = true)}
  >{#if icon}<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"
      ><path class="frame" d="M1 1h18v18H1z" /><path d="M9 5h2v2H9zM9 9h2v6H9z" /></svg
    >{:else}{label}{/if}</button
>

{#if anchor}
  <FloatingTooltip x={anchor.left} y={anchor.bottom}>
    <div {id} role="tooltip" class="minecraft-tooltip tip">{@render children()}</div>
  </FloatingTooltip>
{/if}

<style>
  button {
    position: relative;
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
  @media (pointer: coarse) {
    /* Easy to tap, though the word is small. */
    button::after {
      position: absolute;
      inset: -10px -4px;
      content: '';
    }
  }
  .icon {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border: 0;
    color: var(--color-text-subtle);
  }
  .icon:hover {
    color: var(--color-text);
  }
  svg {
    width: 20px;
    height: 20px;
    fill: currentColor;
  }
  .frame {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
  }
  .tip {
    font-size: var(--text-base);
    line-height: 1.5;
  }
</style>
