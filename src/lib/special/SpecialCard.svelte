<script lang="ts">
  import ItemIcon from '../items/ItemIcon.svelte';
  import NeiHandlerPage from './NeiHandlerPage.svelte';
  import type { QuestLinksRepository } from '../questbook/linksRepository';
  import {
    specialCategory,
    type SpecialRecord,
    type SpecialResolver,
    type SpecialViewType,
  } from './specialData';
  import { lootBagPayload, plainLootBag, withFortune } from './lootBags';
  import Checkbox from '../ui/Checkbox.svelte';
  import MinecraftText from '../ui/MinecraftText.svelte';
  import { parseMinecraftCodes } from '../ui/minecraftText';
  import type { RecipeView } from '../types';
  import { handlerIconUrl } from '../recipes/neiHandlerArt';
  import { machineUiTheme } from '../recipes/machineUi';
  import type { PackedNeiHandler } from '../dataset/datasetSchema';
  import type { MultiblockPayload, MultiblockRepository } from '../multiblocks/repository';
  import EmptyState from '../ui/EmptyState.svelte';
  import LoadingProgress from '../ui/LoadingProgress.svelte';

  let {
    record,
    itemId = '',
    handler,
    viewType,
    resolve,
    navigate,
    showAll,
    showingGlobal = false,
    questLinks,
    openQuest,
    questLinksLoading = false,
    multiblocks,
    filter = '',
  }: {
    record: SpecialRecord;
    /** The item whose page this is on. */
    itemId?: string;
    handler?: PackedNeiHandler;
    viewType?: SpecialViewType;
    resolve: SpecialResolver;
    navigate: (id: string, view: RecipeView) => void;
    /** Opens all pages of this kind. Left out where the page only explains something else. */
    showAll?: () => void;
    showingGlobal?: boolean;
    questLinks?: QuestLinksRepository;
    openQuest?: (id: string) => void;
    questLinksLoading?: boolean;
    multiblocks?: MultiblockRepository;
    filter?: string;
  } = $props();
  const category = $derived(specialCategory(record.category) ?? record.category);
  const lootBag = $derived(category === 'lootBag' ? lootBagPayload(record) : undefined);
  const enchantedBag = $derived(
    lootBag && (plainLootBag(itemId) === lootBag.bagGoodsId ? itemId : lootBag.fortuneBagGoodsId),
  );
  let fortune = $derived(enchantedBag === itemId);
  const shown = $derived(fortune && enchantedBag ? withFortune(record, enchantedBag) : record);
  // NEI heads a page with its handler's name. The world-gen tables of datasets
  // exported before their native scenes also need their own title.
  const title = $derived(
    category === 'worldgenLoot' && !('nativeScene' in (record.payload as object))
      ? record.title.replace(/^(?:Forge|Twilight) Loot:\s*/i, '')
      : undefined,
  );
  const loadMultiblockView = () => import('../multiblocks/MultiblockView.svelte');
  const multiblock = $derived(category === 'multiblock' ? multiblocks : undefined);
  const iconId = $derived(handler?.iconGoodsId ?? viewType?.iconId);
  const iconEntry = $derived(iconId ? resolve(iconId) : undefined);
  const texture = $derived(handlerIconUrl(handler));
  const iconLabel = $derived(
    parseMinecraftCodes(handler?.name ?? viewType?.label ?? record.category).plainText,
  );
  const markLabel = $derived(showingGlobal ? 'Back to this item' : `All ${iconLabel}`);
</script>

<article
  class="special-card nei-panel"
  class:multiblock
  data-record-id={record.id}
  style:--recipe-text={machineUiTheme.textColor}
  style:--recipe-title={machineUiTheme.titleColor}
  style:--recipe-shadow={machineUiTheme.textShadow}
>
  <header class="special-card-head">
    <button
      class="special-mark"
      type="button"
      onclick={showAll}
      disabled={!showAll}
      title={showAll ? markLabel : undefined}
      aria-label={showAll ? markLabel : iconLabel}
    >
      {#if texture}
        <img src={texture} width="40" height="40" alt="" />
      {:else if iconEntry}
        <ItemIcon entry={iconEntry} size={40} frame={false} />
      {:else}
        <span class="special-fallback">{viewType?.glyph ?? '✦'}</span>
      {/if}
    </button>
    <div>
      {#if multiblock}
        <h2>{record.title}</h2>
      {:else if title}
        <span class="special-eyebrow">{iconLabel}</span>
        <h2>{title}</h2>
      {:else}
        <h2><MinecraftText text={handler?.recipeName || iconLabel} inline /></h2>
      {/if}
      {#if record.subtitle}<p>{record.subtitle}</p>{/if}
    </div>
    {#if lootBag?.combineWithTrash && enchantedBag}
      <Checkbox bind:checked={fortune}><span class="fortune">Fortune III</span></Checkbox>
    {/if}
  </header>
  <div class="special-card-body">
    {#if multiblock}
      {#await loadMultiblockView()}
        <LoadingProgress title="Loading blocks…" />
      {:then { default: MultiblockView }}
        <MultiblockView
          payload={record.payload as MultiblockPayload}
          repository={multiblock}
          {filter}
          {resolve}
          {navigate}
        />
      {:catch error}
        <EmptyState
          error
          title="The multiblock didn’t load"
          text="Check your connection and open the page again."
          details={String(error)}
        />
      {/await}
    {:else}
      <NeiHandlerPage
        record={shown}
        {category}
        {iconLabel}
        {resolve}
        {navigate}
        {questLinks}
        {openQuest}
        {questLinksLoading}
      />
    {/if}
  </div>
</article>

<style>
  .special-card {
    width: 100%;
    max-width: 550px;
    min-width: 0;
    justify-self: start;
  }
  /* The 3D view takes the width that recipes share. */
  .special-card.multiblock {
    grid-column: 1/-1;
    max-width: 1020px;
    justify-self: stretch;
  }
  .special-card-head {
    min-height: 48px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 10px;
  }
  .special-card-head > div {
    min-width: 0;
    flex: 1;
  }
  .special-mark {
    width: 42px;
    height: 42px;
    flex: 0 0 42px;
    display: grid;
    place-items: center;
    padding: 0;
    border: 0;
    background: none;
    color: var(--recipe-text);
    cursor: pointer;
  }
  .special-mark:hover {
    filter: brightness(1.2);
  }
  .special-fallback {
    font-size: 27px;
    line-height: 1;
  }
  .special-eyebrow {
    display: block;
    font:
      12px/16px Minecraft,
      monospace;
  }
  .special-card h2 {
    margin: 3px 0 0;
    overflow-wrap: anywhere;
    color: var(--recipe-title);
    font:
      18px/24px Minecraft,
      monospace;
    text-shadow: var(--recipe-shadow);
  }
  .fortune {
    display: block;
    /* On one line with the title. */
    margin-top: 3px;
    color: var(--recipe-title);
    font:
      18px/24px Minecraft,
      monospace;
    text-shadow: var(--recipe-shadow);
  }
  .special-card-head p {
    margin: 4px 0 0;
    font:
      12px/16px Minecraft,
      monospace;
  }
  .special-card-body {
    padding: 10px;
  }
</style>
