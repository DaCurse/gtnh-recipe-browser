<script lang="ts">
  import ItemIcon from '../items/ItemIcon.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import MinecraftText from '../ui/MinecraftText.svelte';
  import SearchField from '../ui/SearchField.svelte';
  import Window from '../ui/Window.svelte';
  import { deduplicateVariantMembers, variantNbtLabel } from './catalogVariants';
  import { minecraftHtmlPlainText } from '../ui/minecraftText';
  import { normalize } from '../search/searchNormalization';
  import type { CatalogBrowseEntry, CatalogEntry } from '../types';

  let {
    group,
    entries,
    close,
    select,
  }: {
    group: CatalogBrowseEntry;
    entries: ReadonlyMap<string, CatalogEntry>;
    close: () => void;
    select: (id: string) => void;
  } = $props();

  const members = $derived(
    group.variantIds
      .map((id) => entries.get(id))
      .filter((entry): entry is CatalogEntry => entry !== undefined),
  );
  let query = $state('');
  let limit = $state(100);
  const filtered = $derived.by(() => {
    const terms = normalize(query).split(/\s+/).filter(Boolean);
    if (terms.length === 0) return members;
    return members.filter((entry) => {
      const haystack = normalize(
        [
          entry.name,
          entry.mod,
          entry.id,
          group.variantLabels?.[entry.id],
          minecraftHtmlPlainText(entry.rawTooltip),
        ].join(' '),
      );
      return terms.every((term) => haystack.includes(term));
    });
  });
  const distinctFiltered = $derived(deduplicateVariantMembers(filtered));
  const visible = $derived(distinctFiltered.slice(0, limit));
</script>

<Window
  name="variant-picker"
  title={group.name}
  label={`Choose ${group.name} variant`}
  width={640}
  fill
  padded={false}
  {close}
>
  <div class="variant-search">
    <SearchField
      bind:value={query}
      label="Search variants"
      placeholder="Search variants"
      clearLabel="Clear variant search"
      autofocus
    />
    <p class="variant-count" aria-live="polite">
      {distinctFiltered.length.toLocaleString()}
      {distinctFiltered.length === 1 ? 'variant' : 'variants'}
    </p>
  </div>
  <div class="variant-list">
    {#each visible as variant (variant.entry.id)}
      {@const entry = variant.entry}
      {@const variantMeta = [
        group.variantLabels?.[entry.id]
          ? `${group.variantLabels[entry.id]} · ${entry.mod}`
          : entry.mod,
        variantNbtLabel(entry),
        variant.duplicateCount > 1 ? `${variant.duplicateCount} identical` : undefined,
      ]
        .filter(Boolean)
        .join(' · ')}
      <button class="variant-row" onclick={() => select(entry.id)}>
        <ItemIcon {entry} size={52} />
        <span>
          <strong><MinecraftText raw={entry.rawName} fallback={entry.name} /></strong>
          <em><MinecraftText raw={entry.rawTooltip} fallback={entry.tooltip} /></em>
          <small>{variantMeta}</small>
        </span>
      </button>
    {:else}
      <EmptyState title="No variants found" text="Try fewer words." />
    {/each}
    {#if visible.length < distinctFiltered.length}
      <button class="mc-button variant-more" onclick={() => (limit += 100)}>
        Show {Math.min(100, distinctFiltered.length - visible.length).toLocaleString()} more
      </button>
    {/if}
  </div>
</Window>

<style>
  .variant-search {
    flex: none;
    padding: 14px 16px 0;
  }
  .variant-count {
    margin: 8px 0;
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
  }
  .variant-list {
    flex: 1;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    padding-bottom: 8px;
    border-top: 1px solid var(--color-border-subtle);
    scrollbar-color: var(--color-border-strong) transparent;
  }
  .variant-row {
    width: 100%;
    min-height: 76px;
    display: grid;
    grid-template-columns: 52px minmax(0, 1fr);
    align-items: center;
    gap: 14px;
    padding: 12px 16px;
    border: 0;
    border-bottom: 1px solid var(--color-border-subtle);
    background: none;
    text-align: left;
    cursor: pointer;
  }
  .variant-row:hover,
  .variant-row:focus-visible {
    background: var(--color-surface-raised);
  }
  .variant-row:focus-visible {
    outline-offset: -2px;
  }
  .variant-row > span,
  .variant-row strong,
  .variant-row small,
  .variant-row em {
    display: block;
    min-width: 0;
  }
  .variant-row strong {
    color: var(--color-text);
    font: 400 16px/22px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
    overflow-wrap: anywhere;
  }
  .variant-row small {
    margin-top: 3px;
    color: var(--color-text-subtle);
    font: 400 var(--text-sm) / 16px var(--font-sans);
    overflow-wrap: anywhere;
  }
  .variant-row em {
    max-height: 48px;
    margin-top: 2px;
    overflow: hidden;
    color: var(--color-text-muted);
    font: 400 var(--text-sm) / 16px var(--font-sans);
    font-style: normal;
  }
  .variant-row em :global(.minecraft-line) {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .variant-row em :global(.minecraft-line.empty) {
    display: none;
  }
  .variant-more {
    margin: 12px auto;
    display: flex;
  }
</style>
