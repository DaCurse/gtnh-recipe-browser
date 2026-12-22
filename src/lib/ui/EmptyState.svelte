<script lang="ts">
  import type { Snippet } from 'svelte';
  let {
    title,
    text,
    retry,
    details,
    error = false,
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
    children?: Snippet;
  } = $props();
  let copied = $state(false);
  async function copy() {
    await navigator.clipboard.writeText(details ?? '');
    copied = true;
  }
</script>

<div class="empty-state" class:error role={error ? 'alert' : 'status'}>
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
  .error .title::before {
    content: '';
    display: block;
    width: 24px;
    height: 4px;
    margin: 0 auto 12px;
    background: var(--color-danger);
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
    display: inline-block;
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
