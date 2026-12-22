<script lang="ts">
  import ItemIcon from './ItemIcon.svelte';
  import type { CatalogEntry } from '../types';
  let {
    entry,
    name = entry.name,
    symbol = false,
    note,
    current = false,
    actions,
  }: {
    entry: CatalogEntry;
    name?: string;
    /** The name is an internal one, such as an ore dictionary entry. */
    symbol?: boolean;
    note?: string;
    current?: boolean;
    actions: { label: string; run: () => void }[];
  } = $props();
</script>

<section class="item-action-row" class:current>
  <ItemIcon {entry} size={56} />
  <div>
    <b class:symbol>{name}</b>
    {#if note}<small>{note}</small>{/if}
  </div>
  <span class="actions">
    {#each actions as action (action.label)}<button class="mc-button small" onclick={action.run}
        >{action.label}</button
      >{/each}
  </span>
</section>

<style>
  .item-action-row {
    display: grid;
    grid-template-columns: 56px minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px 14px;
    padding: 12px 0;
  }
  .item-action-row + :global(.item-action-row) {
    border-top: 1px solid var(--color-border-subtle);
  }
  .item-action-row:first-child {
    padding-top: 0;
  }
  .item-action-row:last-child {
    padding-bottom: 0;
  }
  div {
    min-width: 0;
  }
  b {
    color: var(--color-text);
    font: 400 16px/22px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
    overflow-wrap: anywhere;
  }
  b.symbol {
    font: 400 var(--text-base) / 22px var(--font-mono);
    text-shadow: none;
  }
  .current b {
    color: var(--color-selected);
  }
  small {
    display: block;
    margin-top: 2px;
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
  }
  .actions {
    display: flex;
    gap: 6px;
  }
  @media (max-width: 600px) {
    .actions {
      grid-column: 2;
    }
  }
</style>
