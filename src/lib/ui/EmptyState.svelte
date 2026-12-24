<script lang="ts">
  import type { Snippet } from 'svelte';
  let {
    title,
    text,
    retry,
    details,
    error = false,
    search = false,
    children,
  }: {
    title: string;
    text?: string;
    /** Shows "Try again". Pass it only when trying again can help. */
    retry?: () => void;
    /** What went wrong in technical words, folded away. */
    details?: string;
    /** Something failed, as opposed to there being nothing to show. */
    error?: boolean;
    /** An invitation to look for something. */
    search?: boolean;
    children?: Snippet;
  } = $props();
  let copied = $state(false);
  async function copy() {
    await navigator.clipboard.writeText(details ?? '');
    copied = true;
  }
</script>

<div class="empty-state" role={error ? 'alert' : 'status'}>
  {#if error || search}
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {#if error}
        <circle cx="12" cy="12" r="10" /><path d="M12 7v6M12 16.9v.2" />
      {:else}
        <circle cx="10" cy="10" r="7" /><path d="m15.5 15.5 5.5 5.5" />
      {/if}
    </svg>
  {/if}
  <p class="title">{title}</p>
  {#if text}<p class="text">{text}</p>{/if}
  {#if retry}<button class="mc-button" onclick={retry}>Try again</button>{/if}
  {@render children?.()}
  {#if details}
    <details>
      <summary>Technical details</summary>
      <pre>{details}</pre>
      {#if typeof navigator !== 'undefined' && navigator.clipboard}<button
          class="mc-button small"
          onclick={copy}>{copied ? 'Copied' : 'Copy'}</button
        >{/if}
    </details>
  {/if}
</div>

<style>
  .empty-state {
    grid-column: 1 / -1;
    width: 100%;
    display: grid;
    justify-items: center;
    align-content: center;
    gap: 8px;
    margin: auto;
    padding: 40px 16px;
    text-align: center;
  }
  .title {
    margin: 0;
    color: var(--color-text);
    font: 400 18px/24px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  svg {
    width: 40px;
    height: 40px;
    margin-bottom: 4px;
    fill: none;
    stroke: var(--color-text-muted);
    stroke-width: 2;
    stroke-linecap: square;
  }
  .text {
    max-width: 440px;
    margin: 0;
    color: var(--color-text-subtle);
    font: 400 var(--text-md) / 1.5 var(--font-sans);
  }
  .empty-state :global(.mc-button) {
    margin-top: 8px;
  }
  details {
    width: min(560px, 100%);
    margin-top: 8px;
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
  }
  summary {
    width: fit-content;
    margin: 0 auto;
    padding: 10px;
    cursor: pointer;
  }
  pre {
    max-height: 200px;
    overflow: auto;
    margin: 4px 0 0;
    padding: 10px;
    background: var(--color-field);
    text-align: left;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    user-select: text;
  }
</style>
