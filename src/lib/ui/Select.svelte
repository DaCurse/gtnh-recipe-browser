<script lang="ts" generics="Value extends string | number">
  import { tick } from 'svelte';

  let {
    value = $bindable(),
    options,
    label,
    highlighted = false,
  }: {
    value: Value;
    options: readonly {
      value: Value;
      label: string;
      description?: string;
      /** Addresses of its picture. Two are drawn over each other. */
      icons?: readonly string[];
    }[];
    label: string;
    /** Gold, for a choice that hides something. */
    highlighted?: boolean;
  } = $props();

  /** Room between the list and the edge of the screen. */
  const EDGE = 4;
  /** The list's outline covers the edge of the button. */
  const OUTLINE = 2;
  let open = $state(false);
  let root = $state<HTMLElement>();
  let button = $state<HTMLButtonElement>();
  let list = $state<HTMLElement>();
  const chosen = $derived(options.find((option) => option.value === value));

  // The pictures are there when the list opens.
  $effect(() => {
    for (const { icons } of options) for (const icon of icons ?? []) new Image().src = icon;
  });

  const rows = () => [...(list?.children ?? [])] as HTMLElement[];

  /** Right under the button, or right over it where that has more room. */
  function place() {
    const anchor = button!.getBoundingClientRect();
    const { style } = list!;
    const under = innerHeight - anchor.bottom - EDGE;
    const over = anchor.top - EDGE;
    const below = list!.scrollHeight <= under || under >= over;
    style.minWidth = `${anchor.width}px`;
    style.maxHeight = `${below ? under : over}px`;
    const { width, height } = list!.getBoundingClientRect();
    style.top = `${below ? anchor.bottom - OUTLINE : anchor.top + OUTLINE - height}px`;
    style.left = `${Math.max(EDGE, Math.min(anchor.left, innerWidth - width - EDGE))}px`;
  }

  // The button can move while the page around it still loads.
  $effect(() => {
    if (!list) return;
    let frame = 0;
    const follow = () => {
      place();
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  });

  async function show() {
    open = true;
    await tick();
    // Over windows too, and never cut off by what it is in.
    list!.showPopover?.();
    place();
    rows()[Math.max(0, options.indexOf(chosen!))]?.focus();
  }

  function hide(returnFocus = true) {
    if (!open) return;
    open = false;
    if (returnFocus) button?.focus({ preventScroll: true });
  }

  function choose(next: Value) {
    hide();
    if (next !== value) value = next;
  }

  function openWithKeys(event: KeyboardEvent) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    void show();
  }

  function move(event: KeyboardEvent, index: number) {
    const { key } = event;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (key === 'Tab') return hide();
    const last = options.length - 1;
    const steps: Record<string, number> = {
      ArrowDown: Math.min(index + 1, last),
      ArrowUp: Math.max(index - 1, 0),
      Home: 0,
      End: last,
    };
    const target =
      steps[key] ??
      options.findIndex(({ label }) => label.toLowerCase().startsWith(key.toLowerCase()));
    if (key === 'Enter' || key === ' ') choose(options[index]!.value);
    else if (key === 'Escape') hide();
    else if (target >= 0) rows()[target]!.focus();
    else return;
    event.preventDefault();
    // Escape closes the list only, not the window it is in.
    event.stopPropagation();
  }
</script>

<svelte:window
  onpointerdown={(event) => {
    if (!root?.contains(event.target as Node)) hide(false);
  }}
  onresize={() => hide()}
  onscrollcapture={(event) => {
    if (event.target !== list) hide(false);
  }}
/>

{#snippet pictures(icons: readonly string[] | undefined)}
  {#if icons}
    <span class="pictures" class:pair={icons.length > 1} aria-hidden="true">
      {#each icons as icon (icon)}<img src={icon} alt="" draggable="false" />{/each}
    </span>
  {/if}
{/snippet}

<span class="select" bind:this={root}>
  <button
    type="button"
    class="mc-button small"
    class:active={highlighted}
    aria-label={`${label}: ${chosen?.label ?? ''}`}
    aria-haspopup="listbox"
    aria-expanded={open}
    bind:this={button}
    onclick={() => (open ? hide() : void show())}
    onkeydown={openWithKeys}
  >
    {@render pictures(chosen?.icons)}
    <span class="chosen">{chosen?.label}</span>
    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
  </button>
  {#if open}
    <ul class="window-frame" popover="manual" role="listbox" aria-label={label} bind:this={list}>
      {#each options as option, index (option.value)}
        <li
          role="option"
          tabindex="-1"
          title={option.description}
          aria-selected={option === chosen}
          onclick={() => choose(option.value)}
          onkeydown={(event) => move(event, index)}
        >
          {@render pictures(option.icons)}
          {option.label}
        </li>
      {/each}
    </ul>
  {/if}
</span>

<style>
  .select {
    display: inline-flex;
    min-width: 0;
  }
  .select > button {
    min-width: 0;
    gap: 4px;
    padding: 2px 6px;
  }
  .chosen {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .pictures {
    position: relative;
    flex: none;
    width: 20px;
    height: 20px;
  }
  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .pair img {
    width: 15px;
    height: 15px;
  }
  .pair img:last-child {
    inset: auto 0 0 auto;
  }
  svg {
    flex: none;
    width: 16px;
    height: 16px;
    margin-left: auto;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: square;
  }
  ul {
    position: fixed;
    inset: auto;
    z-index: 50;
    margin: 0;
    padding: 4px;
    overflow: auto;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    padding: 2px 12px 2px 6px;
    font:
      400 14px/20px Minecraft,
      monospace;
    text-shadow: 2px 2px var(--mc-text-shadow);
    white-space: nowrap;
    cursor: pointer;
  }
  @media (pointer: coarse) {
    li {
      min-height: 40px;
    }
  }
  li:hover,
  li:focus {
    background: var(--color-surface-raised);
  }
  li:focus-visible {
    outline-offset: -2px;
  }
  li[aria-selected='true'] {
    color: var(--gold-84);
  }
</style>
