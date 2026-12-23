<script lang="ts">
  import { onMount } from 'svelte';
  import ProgressBar from '../ui/ProgressBar.svelte';
  import Window from '../ui/Window.svelte';
  import { isOfflinePack } from './datasetVersions';
  import { hasCachedAsset } from './storage';
  import { questVersions } from '../questbook/repository';
  import { questbook } from '../questbook/state.svelte';
  import type { QuestVersion } from '../questbook/types';
  import { formatBytes } from '../ui/formatBytes';
  import type { DatasetManagerState } from './datasetManagerState.svelte';
  import type { DatasetState } from '../types';
  let {
    manager,
    currentDatasetId,
    recipeVersion,
  }: {
    manager: DatasetManagerState;
    currentDatasetId?: string;
    recipeVersion: string;
  } = $props();
  const installProgress = $derived(manager.installProgress);
  const busy = $derived(Boolean(manager.installingDatasetId || manager.switchingDatasetId));
  let section = $state<'items' | 'quests'>(
    new URL(location.href).searchParams.get('page') === 'quests' ? 'quests' : 'items',
  );
  let questDatasets = $state<QuestVersion[]>([]);
  let questCached = $state<Record<string, boolean>>({});
  let questIndexLoading = $state(true);
  let questIndexError = $state('');
  let choosingQuest = $state('');
  const selectedQuest = $derived(
    questbook.preferredVersion(questDatasets, recipeVersion, questbook.version)?.version ?? '',
  );
  function status(state?: DatasetState): string {
    if (state?.status === 'complete') return 'Available offline';
    if (state?.status === 'partial') return 'Partly downloaded';
    return state ? 'Only what you opened is saved' : '';
  }
  async function refreshQuests() {
    questIndexLoading = true;
    questIndexError = '';
    try {
      const index = await questVersions();
      const cached = await Promise.all(
        index.value.versions.map(
          async (version) => [version.sha256, await hasCachedAsset(version.sha256)] as const,
        ),
      );
      questCached = Object.fromEntries(cached);
      questDatasets = index.value.versions;
    } catch {
      questIndexError = 'The quest versions didn’t load.';
    } finally {
      questIndexLoading = false;
    }
  }
  async function chooseQuest(version: QuestVersion) {
    choosingQuest = version.version;
    try {
      await questbook.selectVersion(version.version, recipeVersion, selectedQuest);
      if (questbook.status === 'ready') {
        questCached = {
          ...questCached,
          [version.sha256]: await hasCachedAsset(version.sha256),
        };
      }
    } finally {
      choosingQuest = '';
    }
  }
  onMount(() => void refreshQuests());
</script>

<Window
  name="manager"
  title="Versions"
  width={640}
  fill
  padded={false}
  close={() => (manager.open = false)}
>
  <div class="dataset-tabs" role="group" aria-label="Show">
    <button
      id="item-datasets-title"
      class="mc-button small"
      aria-pressed={section === 'items'}
      onclick={() => (section = 'items')}
      ><img src="./assets/navigation/items.png" alt="" width="20" height="20" />Items & recipes</button
    >
    <button
      id="quest-datasets-title"
      class="mc-button small"
      aria-pressed={section === 'quests'}
      onclick={() => (section = 'quests')}
      ><img src="./assets/navigation/quests.png" alt="" width="20" height="20" />Questbook</button
    >
  </div>
  <section
    class="dataset-section"
    hidden={section !== 'items'}
    aria-labelledby="item-datasets-title"
  >
    <p>Pick a version to browse. Download it to use it offline.</p>
    {#if manager.loading && !manager.datasets.length}<p role="status">Loading versions…</p>{/if}
    <div class="dataset-list">
      {#each manager.datasets as managed (managed.version.datasetId)}
        {@const current = currentDatasetId === managed.version.datasetId}
        {@const installing = manager.installingDatasetId === managed.version.datasetId}
        {@const switching = manager.switchingDatasetId === managed.version.datasetId}
        {@const usage = manager.storageReport.byDataset[managed.version.datasetId]}
        {@const size = managed.state ? usage?.exclusiveBytes : managed.version.offlineBytes}
        <article class="dataset" class:active={current}>
          <div class="dataset-summary">
            <div>
              <h4>
                {managed.version.gtnhVersion}{#if current}<span class="active-label">Selected</span
                  >{/if}
              </h4>
              {#if managed.state}<small>{status(managed.state)}</small>{/if}
              {#if managed.newRevisionAvailable}<small class="update-label">Update available</small
                >{/if}
              {#if managed.stale}<small>No longer offered for download</small>{/if}
            </div>
            <data
              class="dataset-size"
              value={size}
              title={managed.state ? 'Space freed if removed' : 'Full offline download'}
              >{formatBytes(size)}</data
            >
          </div>
          {#if installing}
            <ProgressBar
              label="Offline download progress"
              value={installProgress
                ? (100 * installProgress.loadedBytes) / (installProgress.totalBytes || 1)
                : undefined}
            />
            {#if installProgress}
              <small>
                <data value={installProgress.loadedBytes}
                  >{formatBytes(installProgress.loadedBytes)}</data
                >
                /
                <data value={installProgress.totalBytes}
                  >{formatBytes(installProgress.totalBytes)}</data
                >
              </small>
            {:else}
              <small role="status">Preparing download…</small>
            {/if}
          {/if}
          <div class="dataset-actions">
            {#if !current && !installing}<button
                class="mc-button small"
                disabled={busy}
                onclick={() => manager.switchDataset(managed.version)}
                >{switching ? 'Switching…' : 'Use version'}</button
              >{/if}
            {#if isOfflinePack(managed.state) && managed.newRevisionAvailable && !installing}<button
                class="mc-button small"
                disabled={busy}
                onclick={() => manager.updateDownload(managed.version)}>Update download</button
              >{/if}
            {#if managed.state?.status !== 'complete'}
              {#if installing}<button
                  class="mc-button small"
                  onclick={() => manager.cancelInstall()}>Cancel</button
                >
              {:else}<button
                  class="mc-button small"
                  disabled={busy}
                  onclick={() => manager.install(managed.version)}
                  >{managed.state?.status === 'partial'
                    ? 'Resume download'
                    : 'Download offline'}</button
                >{/if}
            {/if}
            {#if managed.state && !installing}<button
                class="mc-button icon-button delete-download"
                aria-label={`Remove ${managed.version.gtnhVersion} download`}
                title="Remove download"
                disabled={busy}
                onclick={() => manager.deleteDataset(managed.state!)}
                ><img
                  src="./assets/machine-ui/nei-trash.png"
                  alt=""
                  width="18"
                  height="18"
                /></button
              >{/if}
          </div>
        </article>
      {:else}{#if !manager.loading}<p>No versions available.</p>{/if}{/each}
    </div>
    {#if manager.error}<p class="manager-error" role="alert">{manager.error}</p>{/if}
  </section>
  <section
    class="dataset-section"
    hidden={section !== 'quests'}
    aria-labelledby="quest-datasets-title"
  >
    <p>Pick a version to browse. It’s saved for offline use.</p>
    {#if questIndexLoading && !questDatasets.length}<p role="status">Loading versions…</p>{/if}
    {#if questIndexError}<p class="manager-error">
        {questIndexError}
        <button class="mc-button small" onclick={refreshQuests}>Try again</button>
      </p>{/if}
    <div class="dataset-list">
      {#each questDatasets as version (version.sha256)}
        {@const current = version.version === selectedQuest}
        {@const ready = questbook.status === 'ready' && questbook.version === version.version}
        {@const cached = ready || questCached[version.sha256]}
        <article class="dataset" class:active={current}>
          <div class="dataset-summary">
            <div>
              <h4>
                {version.version}{#if current}<span class="active-label">Selected</span>{/if}
              </h4>
              <small
                ><data value={version.questCount}>{version.questCount.toLocaleString()}</data>
                quests · {#if cached}Available offline{:else}<data value={version.bytes}
                    >{formatBytes(version.bytes)}</data
                  >{/if}</small
              >
            </div>
            {#if !current || (!cached && !questIndexLoading)}<button
                class="mc-button small"
                disabled={questbook.status === 'loading' || !!choosingQuest}
                onclick={() => chooseQuest(version)}
                >{choosingQuest === version.version
                  ? 'Loading…'
                  : current
                    ? 'Download offline'
                    : 'Use version'}</button
              >{/if}
          </div>
          {#if choosingQuest === version.version}<ProgressBar
              value={questbook.progress}
              label="Questbook download progress"
            />{/if}
        </article>
      {/each}
    </div>
    {#if questbook.status === 'error'}<p class="manager-error" role="alert">
        {questbook.error}
      </p>{/if}
  </section>
  {#if manager.storageUsage !== undefined}<p class="storage">
      <data value={manager.storageUsage}>{formatBytes(manager.storageUsage)}</data> stored on this device
    </p>{/if}
</Window>

<style>
  .dataset-tabs {
    flex: none;
    display: flex;
    gap: 6px;
    padding: 14px 16px 10px;
  }
  .dataset-tabs img,
  .delete-download img {
    image-rendering: pixelated;
  }
  .dataset-section {
    flex: 1;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    padding: 0 16px;
    scrollbar-color: var(--color-border-strong) transparent;
  }
  .dataset-section[hidden] {
    display: none;
  }
  p {
    margin: 0 0 8px;
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
  }
  h4 {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin: 0;
    font: 400 18px/24px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  .active h4 {
    color: var(--color-selected);
  }
  .dataset {
    padding: 14px 0;
    border-top: 1px solid var(--color-border-subtle);
  }
  .dataset:first-child {
    border-top: 0;
  }
  .dataset-summary {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
  }
  .dataset-summary > div {
    min-width: 0;
  }
  .dataset-summary .mc-button {
    flex: none;
  }
  small {
    display: block;
    margin-top: 2px;
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
  }
  .active-label {
    color: var(--color-text-muted);
    font: 400 var(--text-sm) / 16px var(--font-sans);
    text-shadow: none;
  }
  .dataset-size {
    flex: none;
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
  }
  .update-label {
    color: var(--color-warning);
  }
  .dataset :global(.load-progress) {
    margin-top: 12px;
  }
  .dataset-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 10px;
  }
  .manager-error {
    color: var(--color-danger);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .storage {
    flex: none;
    margin: 0;
    padding: 12px 16px;
    border-top: 1px solid var(--color-border-subtle);
    text-align: center;
  }
</style>
