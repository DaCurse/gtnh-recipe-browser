<script lang="ts">
  import { onMount } from 'svelte';
  import ItemIcon from '../items/ItemIcon.svelte';
  import MinecraftText from '../ui/MinecraftText.svelte';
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
  let searchInput: HTMLInputElement;
  const isGtOre = $derived(group.variantKind === 'gtOre');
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

  onMount(() => searchInput.focus());
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && close()} />

<div
  class="variant-backdrop"
  role="presentation"
  onclick={(event) => event.target === event.currentTarget && close()}
>
  <div
    class="variant-picker"
    role="dialog"
    aria-modal="true"
    aria-label={`Choose ${group.name} variant`}
  >
    <button class="variant-close" onclick={close} aria-label="Close variant picker">×</button>
    <small>{isGtOre ? 'GT ORE VARIANTS' : 'EXACT ITEM VARIANTS'}</small>
    <h2>{group.name}</h2>
    <p>
      {isGtOre
        ? `${members.length.toLocaleString()} host stones share this ore material. Choose the exact block.`
        : `${members.length.toLocaleString()} stacks share this item family. Equivalent serialized variants are grouped.`}
    </p>
    <div class="variant-search">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="10.5" cy="10.5" r="6.5"></circle>
        <path d="m15.5 15.5 4 4"></path>
      </svg>
      <input
        bind:this={searchInput}
        bind:value={query}
        placeholder={isGtOre
          ? 'Search host stone, tooltip, or identifier…'
          : 'Search material, tooltip, or identifier…'}
      />
      {#if query}<button onclick={() => (query = '')} aria-label="Clear variant search">×</button
        >{/if}
    </div>
    <div class="variant-count">
      {distinctFiltered.length.toLocaleString()} matching variants{distinctFiltered.length !==
      filtered.length
        ? ` (${filtered.length - distinctFiltered.length} equivalent rows grouped)`
        : ''}
    </div>
    <div class="variant-list">
      {#each visible as variant (variant.entry.id)}
        {@const entry = variant.entry}
        {@const variantMeta = [
          group.variantLabels?.[entry.id]
            ? `${group.variantLabels[entry.id]} · ${entry.mod}`
            : entry.mod,
          variantNbtLabel(entry),
          variant.duplicateCount > 1 ? `${variant.duplicateCount} equivalent stacks` : undefined,
        ]
          .filter(Boolean)
          .join(' · ')}
        <button class="variant-row" onclick={() => select(entry.id)}>
          <ItemIcon {entry} size={52} />
          <span>
            <strong><MinecraftText raw={entry.rawName} fallback={entry.name} /></strong>
            <small>{variantMeta}</small>
            <em><MinecraftText raw={entry.rawTooltip} fallback={entry.tooltip} /></em>
          </span>
          <b>›</b>
        </button>
      {:else}
        <div class="variant-empty">No variants match this search.</div>
      {/each}
      {#if visible.length < distinctFiltered.length}
        <button class="mc-button variant-more" onclick={() => (limit += 100)}>
          Load next {Math.min(100, distinctFiltered.length - visible.length).toLocaleString()}
        </button>
      {/if}
    </div>
  </div>
</div>

<style>
  .variant-backdrop {
    position: fixed;
    inset: 0;
    z-index: 2500;
    display: grid;
    place-items: center;
    padding: 18px;
    background: var(--neutral-15-a81);
  }
  .variant-picker {
    position: relative;
    width: min(680px, 100%);
    max-height: min(84vh, 760px);
    display: flex;
    flex-direction: column;
    padding: 26px;
    border: 1px solid var(--neutral-45);
    border-radius: var(--radius-lg);
    background: var(--color-surface);
    box-shadow: 0 30px 90px var(--black);
  }
  .variant-close {
    position: absolute;
    right: 14px;
    top: 12px;
    width: 44px;
    height: 44px;
    border: 0;
    background: none;
    color: var(--color-text-muted);
    font-size: 28px;
    cursor: pointer;
  }
  .variant-picker > small {
    color: var(--neutral-71);
    font:
      9px/13px Minecraft,
      system-ui,
      sans-serif;
    letter-spacing: 0;
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  h2 {
    margin: 7px 48px 5px 0;
    color: var(--color-text);
    font:
      18px/24px Minecraft,
      system-ui,
      sans-serif;
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  p {
    margin: 0 40px 17px 0;
    color: var(--color-text-muted);
    font-size: var(--text-md);
    line-height: 1.5;
  }
  .variant-search {
    min-height: 46px;
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 0 10px;
    border: 1px solid var(--neutral-43);
    border-radius: var(--radius-md);
    background: var(--color-surface-deep);
  }
  .variant-search svg {
    width: 19px;
    height: 19px;
    fill: none;
    stroke: var(--neutral-67);
    stroke-width: 1.8;
    stroke-linecap: round;
  }
  .variant-search input {
    min-width: 0;
    height: 44px;
    flex: 1;
    border: 0;
    outline: 0;
    color: var(--color-text);
    background: none;
  }
  .variant-search button {
    width: 36px;
    height: 36px;
    border: 0;
    background: none;
    color: var(--color-text-muted);
    font-size: 22px;
    cursor: pointer;
  }
  .variant-count {
    padding: 8px 3px;
    color: var(--neutral-63);
    font-size: var(--text-xs);
  }
  .variant-list {
    min-height: 0;
    overflow: auto;
    border: 1px solid var(--neutral-37);
    border-radius: var(--radius-md);
    background: var(--color-surface-sunken);
  }
  .variant-row {
    width: 100%;
    min-height: 76px;
    display: grid;
    grid-template-columns: 54px minmax(0, 1fr) 18px;
    align-items: center;
    gap: 11px;
    padding: 10px;
    border: 0;
    border-bottom: 1px solid var(--neutral-32);
    background: none;
    text-align: left;
    cursor: pointer;
  }
  .variant-row:hover,
  .variant-row:focus-visible {
    background: var(--color-surface-raised);
  }
  .variant-row > span {
    min-width: 0;
    overflow: hidden;
  }
  .variant-row strong,
  .variant-row small,
  .variant-row em {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .variant-row strong {
    color: var(--color-text);
    font:
      18px/24px Minecraft,
      system-ui,
      sans-serif;
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  .variant-row small {
    margin-top: 2px;
    color: var(--blue-56);
    font:
      9px/13px Minecraft,
      system-ui,
      sans-serif;
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  .variant-row em {
    max-height: 4.2em;
    margin-top: 4px;
    overflow: hidden;
    color: var(--mauve-72);
    font:
      400 9px/13px Minecraft,
      system-ui,
      sans-serif;
    font-style: normal;
    text-shadow: 2px 2px var(--mc-text-shadow);
    white-space: normal;
  }
  .variant-row em :global(.minecraft-line) {
    min-height: 1.4em;
    white-space: nowrap;
  }
  .variant-row > b {
    color: var(--neutral-63);
    font-size: var(--text-3xl);
  }
  .variant-more {
    width: 100%;
    min-height: 48px;
    border: 0;
    background: var(--color-surface-raised);
    color: var(--color-text-secondary);
    cursor: pointer;
  }
  .variant-empty {
    padding: 50px 20px;
    color: var(--color-text-subtle);
    text-align: center;
  }
  @media (max-width: 600px) {
    .variant-backdrop {
      padding: 12px;
    }
    .variant-picker {
      max-height: calc(100dvh - 24px);
      padding: 21px 14px 14px;
    }
    .variant-row {
      min-height: 82px;
      padding: 11px 7px;
    }
  }
</style>
