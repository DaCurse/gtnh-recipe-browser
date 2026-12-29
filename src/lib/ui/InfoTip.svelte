<script lang="ts">
  import type { Snippet } from 'svelte';
  /**
   * An "i" that explains something. It opens on hover, and stays open after a tap or a click,
   * until the next one anywhere else or on the text.
   * The text lies below the closest positioned parent, so that it has the room of that one.
   */
  let { label, children }: { label: string; children: Snippet } = $props();
  const uid = $props.id();
  let root = $state<HTMLElement>();
  let hovered = $state(false);
  let pinned = $state(false);
  const open = $derived(hovered || pinned);
  function close() {
    hovered = false;
    pinned = false;
  }
</script>

<svelte:window
  onpointerdown={(event) => {
    if (!root?.contains(event.target as Node)) close();
  }}
  onkeydown={(event) => {
    if (event.key === 'Escape') close();
  }}
/>

<!-- svelte-ignore a11y_no_static_element_interactions (The button does the same without a mouse.) -->
<span
  class="info"
  bind:this={root}
  onpointerenter={({ pointerType }) => (hovered = pointerType === 'mouse')}
  onpointerleave={() => (hovered = false)}
  onfocusout={({ relatedTarget }) => {
    if (!root?.contains(relatedTarget as Node | null)) pinned = false;
  }}
>
  <button
    type="button"
    aria-label={label}
    aria-expanded={open}
    aria-controls={open ? uid : undefined}
    onclick={() => (pinned = !pinned)}
  >
    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path class="frame" d="M1 1h18v18H1z" /><path d="M9 5h2v2H9zM9 9h2v6H9z" />
    </svg>
  </button>
  {#if open}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (Escape closes it too.) -->
    <span id={uid} class="tip window-frame" class:pinned role="note" onclick={close}
      >{@render children()}</span
    >
  {/if}
</span>

<style>
  button {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-text-subtle);
    cursor: pointer;
  }
  button:hover,
  button[aria-expanded='true'] {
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
    position: absolute;
    z-index: 5;
    top: 100%;
    left: 0;
    width: min(360px, 100%);
    padding: 12px;
    font: 400 var(--text-md) / 1.5 var(--font-sans);
    text-shadow: none;
  }
  /* While only hovered, it must not keep the mouse from what it covers. */
  .tip:not(.pinned) {
    pointer-events: none;
  }
</style>
