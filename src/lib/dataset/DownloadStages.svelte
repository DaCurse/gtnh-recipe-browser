<script lang="ts">
  import { formatBytes } from '../ui/formatBytes';
  import ProgressBar from '../ui/ProgressBar.svelte';

  interface Stage {
    name: 'shared' | 'own';
    label: string;
    loadedBytes: number;
    totalBytes: number;
  }
  /** What a download loads, in this order. */
  let { stages }: { stages: Stage[] } = $props();
  const megabytes = (bytes: number) => (bytes / 1024 ** 2).toFixed(1);
</script>

<div class="stages">
  {#each stages as { name, label, loadedBytes, totalBytes } (name)}
    <div class={name} style:flex-grow={totalBytes}>
      <ProgressBar
        {label}
        value={(100 * loadedBytes) / totalBytes}
        color={name === 'shared' ? 'var(--color-storage-shared)' : 'var(--color-storage-own)'}
      />
      <span class:waiting={!loadedBytes}
        >{label}
        <data value={loadedBytes}>{megabytes(loadedBytes)}</data> /
        <data value={totalBytes}>{formatBytes(totalBytes)}</data></span
      >
    </div>
  {/each}
</div>

<style>
  .stages {
    display: flex;
    gap: var(--space-2);
    margin-top: 12px;
  }
  .stages > div {
    flex: 1 1 0;
    min-width: max-content;
  }
  span {
    display: block;
    margin-top: 4px;
    color: var(--color-text-muted);
    font-size: var(--text-base);
  }
  .waiting {
    color: var(--color-text-placeholder);
  }
</style>
