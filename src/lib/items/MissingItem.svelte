<script lang="ts">
  import { DatasetRepository } from '../dataset/dataset';
  import { latestVersion } from '../dataset/datasetVersions';
  import type { DatasetVersion } from '../types';
  import EmptyState from '../ui/EmptyState.svelte';
  let {
    id,
    repository,
    openVersion,
  }: {
    id: string;
    repository: DatasetRepository;
    openVersion: (version: DatasetVersion) => void;
  } = $props();
  let latest = $state.raw<{ version: DatasetVersion; hasItem?: boolean }>();
  $effect(() => {
    const controller = new AbortController();
    latest = undefined;
    const search = async () => {
      const version = latestVersion(await DatasetRepository.availableVersions());
      if (controller.signal.aborted || !version || version.datasetId === repository.datasetId)
        return;
      latest = { version };
      const entry = await DatasetRepository.comparisonEntry(
        version.datasetId,
        id,
        repository,
        () => {},
        controller.signal,
      );
      if (!controller.signal.aborted) latest = { version, hasItem: entry !== undefined };
    };
    search().catch((error: unknown) => {
      if (controller.signal.aborted) return;
      console.warn('Unable to look for the item in the latest version', error);
      latest = undefined;
    });
    return () => controller.abort();
  });
</script>

<EmptyState title={`This item isn’t in ${repository.gtnhVersion}`}>
  <div class="latest">
    {#if latest?.hasItem}
      {@const { version } = latest}
      <button class="mc-button" onclick={() => openVersion(version)}
        >Open in {version.gtnhVersion}</button
      >
    {:else if latest && latest.hasItem === undefined}
      Looking for it in {latest.version.gtnhVersion}…
    {/if}
  </div>
</EmptyState>

<style>
  /* The button takes the place of the note without moving the title. */
  .latest {
    display: grid;
    place-items: center;
    min-height: 56px;
    color: var(--color-text-subtle);
    font: 400 var(--text-md) / 1.5 var(--font-sans);
  }
</style>
