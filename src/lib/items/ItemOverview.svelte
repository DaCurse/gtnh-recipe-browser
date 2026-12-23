<script lang="ts">
  import { ItemTouch } from './itemTouch.svelte';
  import CatalogTooltipContent from '../tooltips/CatalogTooltipContent.svelte';
  import FloatingCatalogTooltip from '../tooltips/FloatingCatalogTooltip.svelte';
  import { CatalogTooltipHover } from '../tooltips/catalogTooltipHover.svelte';
  import ItemIcon from './ItemIcon.svelte';
  import { oreDictionaryName } from './oreDictionaryName';
  import ItemVersionComparison from './ItemVersionComparison.svelte';
  import type { DatasetRepository } from '../dataset/dataset';
  import { oreCycle } from './oreCycle';
  import type { CatalogEntry, RecipeView } from '../types';

  let {
    selected,
    loading = false,
    error = '',
    retry,
    entryById,
    repository,
    navigate,
  }: {
    selected: CatalogEntry;
    loading?: boolean;
    error?: string;
    retry?: () => void;
    entryById: ReadonlyMap<string, CatalogEntry>;
    repository: DatasetRepository;
    navigate: (id: string, view: RecipeView) => void;
  } = $props();

  const iconEntry = $derived(
    (selected.kind === 'oreDict' || selected.kind === 'itemGroup') && selected.members?.length
      ? (entryById.get(selected.members[$oreCycle % selected.members.length]) ?? selected)
      : selected,
  );
  const tooltip = new CatalogTooltipHover();
  const touch = new ItemTouch();
  const tooltipAction = 'Left-click: Recipes · Right-click: Usages';
</script>

<div class="item-head" class:compact={selected.tooltipLayout === 'compact'}>
  <div class="item-overview-actions">
    <ItemIcon entry={iconEntry} size={72} />
    {#key repository.datasetId + selected.id}
      <ItemVersionComparison id={selected.id} {repository} />
    {/key}
  </div>
  <div class="item-overview">
    <CatalogTooltipContent entry={selected} {loading} {error} {retry} />
  </div>
</div>

{#if (selected.kind === 'oreDict' || selected.kind === 'itemGroup') && selected.members}
  <div class="ore-members" aria-label="Interchangeable ingredient members">
    <p>
      {selected.members.length.toLocaleString()}
      {selected.members.length === 1 ? 'item counts' : 'items count'} as
      {#if selected.kind === 'oreDict'}<span class="symbol">{oreDictionaryName(selected.id)}</span
        >{:else}{selected.name}{/if}
    </p>
    <div>
      {#each selected.members as memberId (memberId)}
        {@const member = entryById.get(memberId)}
        {#if member}
          <button
            use:touch.action={{
              key: member.id,
              entry: member,
              activate: (entry) => navigate(entry.id, 'recipes'),
              navigate,
              clearHover: () => tooltip.clear(),
            }}
            aria-label={`${member.name}: left-click for recipes, right-click for usages`}
            onpointerenter={(event) => tooltip.pointer(event, member)}
            onpointermove={(event) => tooltip.pointer(event)}
            onpointerleave={() => tooltip.clear()}
            onfocus={(event) => tooltip.focus(event, member)}
            onblur={() => tooltip.clear()}
            onclick={() => {
              tooltip.clear();
              navigate(member.id, 'recipes');
            }}
            oncontextmenu={(event) => {
              event.preventDefault();
              tooltip.clear();
              navigate(member.id, 'usages');
            }}><ItemIcon entry={member} size={52} /></button
          >
        {/if}
      {/each}
    </div>
  </div>
{/if}

{#if tooltip.entry}
  <FloatingCatalogTooltip
    entry={tooltip.entry}
    x={tooltip.x}
    y={tooltip.y}
    action={tooltipAction}
  />
{/if}

<style>
  .item-overview-actions {
    flex: none;
    width: 72px;
    display: grid;
    justify-items: center;
    gap: 4px;
  }
  .item-head {
    display: flex;
    align-items: flex-start;
    gap: 16px;
    max-width: 1020px;
    margin: auto;
  }
  .item-overview {
    width: min(720px, calc(100% - 88px));
    min-width: 0;
  }
  .item-head.compact :global(.minecraft-tooltip) {
    padding-top: 4px;
    padding-bottom: 5px;
  }
  .item-head.compact :global(.tooltip-header) {
    line-height: 1.15;
  }
  .item-head.compact :global(.tooltip-registry) {
    margin-top: 2px;
    line-height: 1.1;
  }
  .item-head.compact :global(.tooltip-text) {
    margin-top: 0;
  }
  .item-head.compact :global(.tooltip-text .minecraft-line) {
    min-height: 1.15em;
  }
  .item-head.compact :global(.tooltip-mod) {
    margin-top: 1px;
    line-height: 1.1;
  }
  .ore-members {
    max-width: 1020px;
    margin: 17px auto 0;
  }
  .ore-members > p {
    margin: 0 0 7px;
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
  }
  .ore-members > div {
    display: flex;
    gap: 3px;
    overflow-x: auto;
    padding: 2px 0 8px;
    scrollbar-color: var(--neutral-43) transparent;
  }
  .ore-members button {
    width: 52px;
    height: 52px;
    flex: 0 0 52px;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
  }
  .ore-members button:hover {
    filter: brightness(1.14);
  }
  @media (max-width: 800px) {
    .item-head {
      gap: 12px;
    }
    .item-overview {
      width: calc(100% - 84px);
    }
  }
</style>
