<script lang="ts">
  import EmptyState from '../ui/EmptyState.svelte';
  import LoadingProgress from '../ui/LoadingProgress.svelte';
  let {
    status,
    stage,
    progress,
    loadingVersion,
    error,
    retry,
  }: {
    status: 'loading' | 'error';
    stage: string;
    progress: number;
    loadingVersion?: string;
    error: string;
    retry: () => void;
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
    <EmptyState
      error
      title="Items didn’t load"
      text="Check your connection and try again."
      details={error}
      {retry}
    />
  {/if}
</main>

<style>
  .state-main {
    display: flex;
    overflow: auto;
  }
</style>
