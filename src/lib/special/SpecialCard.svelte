<script lang="ts">
  import ItemIcon from '../items/ItemIcon.svelte';
  import NeiHandlerPage from './NeiHandlerPage.svelte';
  import QuestSpecialCard from '../questbook/QuestSpecialCard.svelte';
  import type { QuestLinksRepository } from '../questbook/linksRepository';
  import {
    specialCategory,
    type SpecialRecord,
    type SpecialResolver,
    type SpecialViewType,
  } from './specialData';
  import MinecraftText from '../ui/MinecraftText.svelte';
  import { parseMinecraftCodes } from '../ui/minecraftText';
  import type { RecipeView } from '../types';
  import { machineUiAsset, machineUiTheme } from '../recipes/machineUi';
  import type { PackedNeiHandler } from '../dataset/datasetSchema';
  import art from '../recipes/neiHandlerArt.json';

  let {
    record,
    handler,
    viewType,
    resolve,
    navigate,
    showAll,
    showingGlobal = false,
    questLinks,
    openQuest,
    questLinksLoading = false,
  }: {
    record: SpecialRecord;
    handler?: PackedNeiHandler;
    viewType?: SpecialViewType;
    resolve: SpecialResolver;
    navigate: (id: string, view: RecipeView) => void;
    showAll: () => void;
    showingGlobal?: boolean;
    questLinks?: QuestLinksRepository;
    openQuest?: (id: string) => void;
    questLinksLoading?: boolean;
  } = $props();
  const category = $derived(specialCategory(record.category) ?? record.category);
  const inputGoods = $derived(record.inputs ?? []);
  const outputGoods = $derived(record.outputs ?? []);
  // NEI heads a page with its handler's name. Quests and the world-gen tables of
  // datasets exported before their native scenes also need their own title.
  const title = $derived(
    category === 'quest' ||
      (category === 'worldgenLoot' && !('nativeScene' in (record.payload as object)))
      ? record.title.replace(/^(?:Forge|Twilight) Loot:\s*/i, '')
      : undefined,
  );
  const iconId = $derived(handler?.iconGoodsId ?? viewType?.iconId);
  const iconEntry = $derived(iconId ? resolve(iconId) : undefined);
  const handlerIcons: Record<string, string> = art.icons;
  const texture = $derived(handler && handlerIcons[handler.class + '|' + handler.name]);
  const iconLabel = $derived(
    parseMinecraftCodes(handler?.name ?? viewType?.label ?? record.category).plainText,
  );
  const questPayload = $derived(record.payload as { questId?: string; view?: RecipeView });
</script>

<article
  class="special-card nei-panel"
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
      title={showingGlobal ? 'Back to this item' : `All ${iconLabel}`}
      aria-label={showingGlobal ? 'Back to this item' : `All ${iconLabel}`}
    >
      {#if texture}
        <img src={machineUiAsset(texture)} width="40" height="40" alt="" />
      {:else if iconEntry}
        <ItemIcon entry={iconEntry} size={40} frame={false} />
      {:else}
        <span class="special-fallback">{viewType?.glyph ?? '✦'}</span>
      {/if}
    </button>
    <div>
      {#if title}
        <span class="special-eyebrow">{iconLabel}</span>
        <h2>{title}</h2>
      {:else}
        <h2><MinecraftText text={handler?.recipeName || iconLabel} inline /></h2>
      {/if}
      {#if record.subtitle}<p>{record.subtitle}</p>{/if}
    </div>
    <span class="special-id" title={record.lookupId ?? record.id}
      >{record.lookupId ?? record.id}</span
    >
  </header>
  <div class="special-card-body">
    {#if category === 'quest' && questLinks && openQuest}
      <QuestSpecialCard
        questId={questPayload.questId ?? ''}
        repository={questLinks}
        {openQuest}
        {resolve}
        {navigate}
        source={questPayload.view === 'usages' ? 'item_usages' : 'item_recipes'}
        goods={questPayload.view === 'usages' ? inputGoods : outputGoods}
      />
    {:else}
      <NeiHandlerPage
        {record}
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
  .special-mark:hover,
  .special-mark:focus-visible {
    filter: brightness(1.2);
  }
  .special-mark:focus-visible {
    outline: 1px solid currentColor;
  }
  .special-fallback {
    font-size: 27px;
  }
  .special-eyebrow {
    display: block;
    font:
      9px/13px Minecraft,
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
  .special-card-head p {
    margin: 4px 0 0;
    font-size: var(--text-xs);
  }
  .special-id {
    display: none;
  }
  .special-card-body {
    padding: 10px;
  }
</style>
