<script lang="ts">
  import type { UnpublishedVersionError } from '../dataset/datasetVersions';
  import type { DatasetVersion } from '../types';
  import EmptyState from '../ui/EmptyState.svelte';
  let {
    error,
    unpublished,
    retry,
    openVersion,
  }: {
    error: string;
    /** The address names a version that isn't published. */
    unpublished?: UnpublishedVersionError;
    retry: () => void;
    openVersion: (version: DatasetVersion) => void;
  } = $props();
  const canUnpack = typeof WebAssembly !== 'undefined';
</script>

{#if unpublished}
  {@const { gtnhVersion, latest } = unpublished}
  <EmptyState
    title={gtnhVersion ? `GTNH ${gtnhVersion} isn’t available here` : 'This version doesn’t exist'}
    text={`The latest version is ${latest.gtnhVersion}.`}
  >
    <button class="mc-button" onclick={() => openVersion(latest)}>Open {latest.gtnhVersion}</button>
  </EmptyState>
{:else}
  <EmptyState
    error
    title="Items didn’t load"
    text={canUnpack
      ? 'Check your connection and try again.'
      : 'WebAssembly is turned off in this browser. Turn it on to load items.'}
    details={error}
    retry={canUnpack ? retry : undefined}
  />
{/if}
