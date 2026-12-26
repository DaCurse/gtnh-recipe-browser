<script lang="ts">
  import type { Snippet } from 'svelte';
  import LoadingProgress from '../ui/LoadingProgress.svelte';
  let {
    status,
    stage,
    progress,
    loadingVersion,
    failed,
  }: {
    status: 'loading' | 'error';
    stage: string;
    progress: number;
    loadingVersion?: string;
    /** Shown when the items didn't load. */
    failed: Snippet;
  } = $props();
</script>

<main class="state-main">
  {#if status === 'loading'}
    <LoadingProgress
      title="Loading items…"
      detail={loadingVersion ? `GTNH ${loadingVersion} · ${stage}` : stage}
      {progress}
      label="Item catalogue loading"
    />
  {:else}
    {@render failed()}
  {/if}
</main>

<style>
  .state-main {
    display: flex;
    overflow: auto;
  }
</style>
