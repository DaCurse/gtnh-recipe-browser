<script lang="ts">
  import type { Snippet } from 'svelte';
  /** Buttons with icons to pick one of several ways, two beside each other on phones. */
  let { label, labelledby, children }: { label?: string; labelledby?: string; children: Snippet } =
    $props();
</script>

<div class="choices" role="group" aria-label={label} aria-labelledby={labelledby}>
  {@render children()}
</div>

<style>
  .choices {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 6px;
  }
  @media (max-width: 520px) {
    .choices {
      display: grid;
      grid-template-columns: 1fr 1fr;
    }
    /* What shows more of them isn't one of them. */
    .choices > :global(.mc-button:not(.wrap)) {
      grid-column: 1 / -1;
    }
  }
  .choices > :global(.mc-button) {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 40px;
    text-align: left;
  }
  .choices :global(span) {
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>
