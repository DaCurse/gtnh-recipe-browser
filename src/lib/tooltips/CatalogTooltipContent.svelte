<script lang="ts">
  import CatalogTooltip from './CatalogTooltip.svelte';
  import TooltipSkeleton from './TooltipSkeleton.svelte';
  import type { CatalogEntry } from '../types';
  let {
    entry,
    loading = false,
    error = '',
    retry,
    action,
    notes,
    colorScores,
  }: {
    entry: CatalogEntry;
    loading?: boolean;
    error?: string;
    retry?: () => void;
    action?: string | string[];
    notes?: readonly string[];
    colorScores?: string;
  } = $props();
</script>

{#if loading}<TooltipSkeleton />
{:else if error}<div class="tooltip-error" role="status">
    Item info didn’t load. {#if retry}<button class="mc-button small" onclick={retry}
        >Try again</button
      >{/if}
  </div>
{:else}<CatalogTooltip {entry} {action} {notes} {colorScores} />{/if}

<style>
  .tooltip-error {
    padding: 14px;
    color: var(--color-text);
    background: var(--mauve-20);
    border: 2px solid var(--purple-41);
  }
</style>
