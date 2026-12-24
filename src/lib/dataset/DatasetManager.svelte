<script lang="ts">
  import { onMount } from 'svelte';
  import DownloadStages from './DownloadStages.svelte';
  import StorageBar from './StorageBar.svelte';
  import ProgressBar from '../ui/ProgressBar.svelte';
  import Window from '../ui/Window.svelte';
  import { replacementFor } from './datasetVersions';
  import { hasCachedAsset } from './storage';
  import { questVersions } from '../questbook/repository';
  import { questbook } from '../questbook/state.svelte';
  import type { QuestVersion } from '../questbook/types';
  import { formatBytes } from '../ui/formatBytes';
  import type { DatasetManagerState } from './datasetManagerState.svelte';
  import type { ManagedDataset } from '../types';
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
  /** While a download is replaced, the row of the new one stands for both. */
  const listed = $derived(
    manager.datasets.filter(({ stale, version }) => {
      const replacement = stale && replacementFor(manager.availableDatasets, version);
      return !replacement || !manager.renewingDatasetIds.includes(replacement.datasetId);
    }),
  );
  const megabytes = (bytes: number) => (bytes / 1024 ** 2).toFixed(1);
  function status({ state, version }: ManagedDataset): string {
    const installing = manager.installingDatasetId === version.datasetId;
    if (manager.renewingDatasetIds.includes(version.datasetId))
      return installing ? 'Replacing your old download' : 'Waiting to replace your old download';
    if (installing) return installProgress ? 'Downloading' : 'Preparing download…';
    if (state?.status === 'complete') return 'Available offline';
    return state ? 'Partly downloaded' : 'Not downloaded';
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
    <p>Select a version to browse, or download it to use offline.</p>
    {#if manager.loading && !manager.datasets.length}<p role="status">Loading versions…</p>{/if}
    {#if manager.sizes}<StorageBar
        sizes={manager.sizes}
        usage={manager.storageUsage}
        datasetIds={manager.datasets.map((managed) => managed.version.datasetId)}
        {currentDatasetId}
      />{/if}
    <div class="dataset-list">
      {#each listed as managed (managed.version.datasetId)}
        {@const current = currentDatasetId === managed.version.datasetId}
        {@const installing = manager.installingDatasetId === managed.version.datasetId}
        {@const renewing = manager.renewingDatasetIds.includes(managed.version.datasetId)}
        {@const switching = manager.switchingDatasetId === managed.version.datasetId}
        {@const size = manager.sizes?.versions[managed.version.datasetId]}
        <article class="dataset" class:active={current}>
          <div class="dataset-title">
            <h4>{managed.version.gtnhVersion}</h4>
            {#if size}<span class="dataset-size"
                >{#if !installing && size.storedOwnBytes && size.storedOwnBytes < size.ownBytes}
                  <data value={size.storedOwnBytes}>{megabytes(size.storedOwnBytes)}</data> /
                {/if}
                <data class="own-size" value={size.ownBytes}>{formatBytes(size.ownBytes)}</data
                ></span
              >{/if}
          </div>
          <small
            ><span role={installing ? 'status' : undefined}>{status(managed)}</span
            >{#if size?.missingSharedBytes && !installing && !renewing}&nbsp;· needs <data
                class="shared-size"
                value={size.missingSharedBytes}>{formatBytes(size.missingSharedBytes)}</data
              > shared{/if}</small
          >
          {#if managed.newRevisionAvailable}<small class="update-label">Update available</small
            >{/if}
          {#if managed.stale}<small>No longer offered for download</small>{/if}
          <div class="dataset-actions">
            <button
              class="mc-button small"
              style:min-width="122px"
              disabled={Boolean(manager.switchingDatasetId) || installing || current}
              onclick={() => manager.switchDataset(managed.version)}
              >{switching ? 'Switching…' : current ? 'Selected' : 'Use version'}</button
            >
            {#if managed.state?.status !== 'complete' && !renewing}
              {#if installing}<button
                  class="mc-button small"
                  onclick={() => manager.cancelInstall()}>Cancel</button
                >
              {:else}<button
                  class="mc-button small"
                  disabled={busy}
                  onclick={() => manager.install(managed.version)}
                  >{managed.state?.status === 'partial' ? 'Resume' : 'Download'}</button
                >{/if}
            {/if}
            {#if managed.state && !installing && !renewing}<button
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
          {#if installing}
            {#if manager.downloadStages.length}<DownloadStages stages={manager.downloadStages} />
            {:else}<ProgressBar label="Offline download progress" />{/if}
          {/if}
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
    <p>Select a version to browse. It’s saved for offline use.</p>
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
        {@const missing = current && !cached && !questIndexLoading}
        <article class="dataset" class:active={current}>
          <div class="dataset-summary">
            <div>
              <h4>
                {version.version}
              </h4>
              <small
                ><data value={version.questCount}>{version.questCount.toLocaleString()}</data>
                quests ·
                <data value={version.bytes}>{formatBytes(version.bytes)}</data>{#if cached}&nbsp;·
                  Available offline{/if}</small
              >
            </div>
            <button
              class="mc-button small"
              style:min-width="122px"
              disabled={questbook.status === 'loading' || !!choosingQuest || (current && !missing)}
              onclick={() => chooseQuest(version)}
              >{choosingQuest === version.version
                ? 'Loading…'
                : missing
                  ? 'Download'
                  : current
                    ? 'Selected'
                    : 'Use version'}</button
            >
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
    font-size: var(--text-base);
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
  .dataset-title {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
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
    font-size: var(--text-base);
  }
  .dataset-size {
    flex: none;
    color: var(--color-text-subtle);
    font-size: var(--text-base);
  }
  .update-label {
    color: var(--color-warning);
  }
  .dataset > :global(.load-progress) {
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
</style>
