<script lang="ts">
  import type { Snippet } from 'svelte';
  let {
    page,
    pages,
    label,
    text = `${page + 1} of ${pages}`,
    change,
    noun = 'page',
    previousDisabled = false,
    nextDisabled = false,
    children,
  }: {
    /** Zero-based. */
    page: number;
    pages: number;
    /** Accessible name of the control. */
    label: string;
    text?: string;
    change: (page: number) => void;
    noun?: string;
    previousDisabled?: boolean;
    nextDisabled?: boolean;
    /** Shows in place of the text. */
    children?: Snippet;
  } = $props();
</script>

<nav class="pager" aria-label={label}>
  <button
    class="mc-button icon-button"
    aria-label={`Previous ${noun}`}
    disabled={page <= 0 || previousDisabled}
    onclick={() => change(page - 1)}
    ><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10 3-5 5 5 5" /></svg></button
  ><span aria-live="polite"
    >{#if children}{@render children()}{:else}{text}{/if}</span
  ><button
    class="mc-button icon-button"
    aria-label={`Next ${noun}`}
    disabled={page + 1 >= pages || nextDisabled}
    onclick={() => change(page + 1)}
    ><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg></button
  >
</nav>

<style>
  .pager {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
  }
  span {
    color: var(--color-text);
    font: 400 14px/20px var(--font-pixel);
    text-shadow: 1px 1px var(--mc-text-shadow);
    text-align: center;
  }
  svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.5;
    stroke-linecap: square;
  }
</style>
