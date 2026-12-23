<script lang="ts">
  import { formatBytes } from '../ui/formatBytes';
  import type { DatasetStorageReport } from '../types';
  let { report, usage = 0 }: { report: DatasetStorageReport; usage?: number } = $props();
  const own = $derived(
    Object.values(report.byDataset)
      .map((dataset) => dataset.exclusiveBytes)
      .filter((bytes) => bytes > 0),
  );
  const ownBytes = $derived(own.reduce((total, bytes) => total + bytes, 0));
  const other = $derived(Math.max(report.untrackedBytes, usage - report.referencedBytes));
  const sharedBytes = $derived(report.referencedBytes - ownBytes);
  const parts = $derived(
    [
      { name: 'shared', label: 'Shared', bytes: sharedBytes },
      { name: 'own', label: sharedBytes ? 'Not shared' : 'Versions', bytes: ownBytes },
      { name: 'other', label: 'Other', bytes: other },
    ].filter((part) => part.bytes > 0),
  );
  const total = $derived(report.referencedBytes + other);
</script>

{#if total}
  <div class="storage-use">
    <p><data value={total}>{formatBytes(total)}</data> stored on this device</p>
    <div class="bar" aria-hidden="true">
      {#each parts as { name, bytes } (name)}{#each name === 'own' ? own : [bytes] as size, index (index)}<span
            class={name}
            style:flex-grow={size}
          ></span>{/each}{/each}
    </div>
    <ul>
      {#each parts as { name, label, bytes } (name)}<li>
          <i class={name}></i>{label}
          <data value={bytes}>{formatBytes(bytes)}</data>
        </li>{/each}
    </ul>
  </div>
{/if}

<style>
  .storage-use {
    padding: var(--space-1) 0 10px;
    color: var(--color-text-subtle);
    font-size: var(--text-base);
  }
  p {
    margin: 0 0 6px;
  }
  .bar {
    display: flex;
    gap: 1px;
    height: 16px;
    border: 2px solid var(--color-bevel-light);
    background: var(--color-field);
  }
  .bar span {
    flex: 0 0 0;
    min-width: 1px;
  }
  .shared {
    background: var(--color-storage-shared);
  }
  .own {
    background: var(--color-storage-own);
  }
  .other {
    background: var(--color-storage-other);
  }
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 14px;
    margin: 6px 0 0;
    padding: 0;
    list-style: none;
  }
  i {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: 6px;
  }
</style>
