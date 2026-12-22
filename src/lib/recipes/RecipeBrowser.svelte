<script lang="ts">
  import { untrack } from 'svelte';
  import { trackEvent } from '../analytics';
  import {
    browserExportFilename,
    createRecipeExport,
    createSpecialExport,
    downloadBrowserExport,
    recipeRecordsForExport,
    specialRecordsForExport,
  } from '../export/browserExport';
  import type { DatasetRepository } from '../dataset/dataset';
  import ItemIcon from '../items/ItemIcon.svelte';
  import RecipeCard from './RecipeCard.svelte';
  import { machineUiAsset } from './machineUi';
  import handlerArt from './neiHandlerArt.json';
  import SpecialCard from '../special/SpecialCard.svelte';
  import { RecipeBrowserState, recipeTabKey } from './recipeBrowserState.svelte';
  import { loadQuestLinks, type QuestLinksRepository } from '../questbook/linksRepository';
  import type { CatalogEntry, RecipeView, SpecialScope } from '../types';

  let {
    repository,
    selected,
    mode,
    specialType,
    specialScope,
    active,
    itemDataLoading,
    itemDataError,
    recipeQuery,
    setRecipeQuery,
    setMode,
    setSpecialNavigation,
    navigate,
    openQuest,
  }: {
    repository: DatasetRepository;
    selected: CatalogEntry;
    mode: RecipeView;
    specialType: string;
    specialScope: SpecialScope;
    active: boolean;
    itemDataLoading: boolean;
    itemDataError: string;
    recipeQuery: string;
    setRecipeQuery: (query: string) => void;
    setMode: (view: RecipeView) => void;
    setSpecialNavigation: (specialType: string, specialScope: SpecialScope) => void;
    navigate: (id: string, view: RecipeView) => void;
    openQuest: (id: string, version: string, chapter?: string) => void;
  } = $props();

  let questLinks = $state.raw<QuestLinksRepository>();
  let questLinksRevision = $state(0);
  let questLinksReady = $state(false);
  $effect(() => {
    const datasetId = repository.datasetId,
      id = selected.id;
    if (!active) return;
    let cancelled = false;
    questLinksReady = false;
    if (questLinks?.data.recipeDatasetId !== datasetId) questLinks = undefined;
    void loadQuestLinks(datasetId)
      .then(async (links) => {
        await links?.prepare(id);
        if (!cancelled) {
          questLinks = links;
          questLinksRevision++;
        }
      })
      .catch(() => {
        /* Optional companion data must not block ordinary recipes. */
      })
      .finally(() => {
        if (!cancelled) questLinksReady = true;
      });
    return () => {
      cancelled = true;
    };
  });

  const browserState = new RecipeBrowserState({
    repository: () => repository,
    selected: () => selected,
    catalogEntry: (id) => entryById.get(id),
    mode: () => mode,
    active: () => active,
    detailReady: () =>
      !itemDataLoading && !itemDataError && (specialType !== 'quests' || questLinksReady),
    extraSpecial: () => {
      void questLinksRevision;
      return questLinks;
    },
    specialType: () => specialType,
    specialScope: () => specialScope,
    onSpecialNavigation: (nextType, nextScope) => setSpecialNavigation(nextType, nextScope),
  });

  function updateRecipeQuery(nextQuery: string) {
    browserState.recipeQuery = nextQuery;
    setRecipeQuery(nextQuery);
  }

  $effect(() => {
    const nextQuery = recipeQuery;
    if (nextQuery !== browserState.recipeQuery) browserState.recipeQuery = nextQuery;
  });
  const entryById = $derived(repository.catalogEntriesById);
  const handlerIcons: Record<string, string> = handlerArt.icons;
  const related = $derived(itemDataLoading || itemDataError ? [] : browserState.related);
  const tabs = $derived(itemDataLoading || itemDataError ? [] : browserState.tabs);
  const activeLabel = $derived(
    tabs.find((tab) => tab.kind === 'recipes' && tab.key === browserState.type)?.label,
  );
  const specialTypes = $derived(browserState.specialTypes);
  const specialHandler = $derived(
    repository.neiRegistry.handlerForSpecialView(browserState.specialType),
  );
  const visibleSpecialRecords = $derived(browserState.visibleSpecialRecords);
  const visibleRecipes = $derived(browserState.visibleRecipes);
  const recipeSearchTotal = $derived(browserState.recipeSearchTotal);
  const recipePageCount = $derived(browserState.recipePageCount);
  const recipeSearchPending = $derived(browserState.recipeSearchPending);
  const paneExportAvailable = $derived(
    !itemDataLoading &&
      !browserState.itemDataLoading &&
      !itemDataError &&
      !browserState.recipeLoading &&
      !browserState.specialLoading &&
      !recipeSearchPending &&
      !browserState.specialSearchPending &&
      (browserState.showingSpecial
        ? !browserState.specialError && visibleSpecialRecords.length > 0
        : !browserState.recipeError && visibleRecipes.length > 0),
  );
  const modeLabel = $derived(browserState.modeLabel);
  const categoryExportLabel = $derived(
    browserState.showingSpecial
      ? `Export all ${browserState.specialTypeLabel}`
      : `Export all ${modeLabel}`,
  );
  const paneExportLabel = $derived(
    browserState.showingSpecial
      ? browserState.showingGlobalSpecial
        ? `Export all ${browserState.specialTypeLabel}`
        : `Export all ${selected.name} ${browserState.specialTypeLabel}`
      : `Export all ${activeLabel || selected.name} ${modeLabel}`,
  );
  const specialSearchTotal = $derived(browserState.specialSearchTotal);
  const specialPageCount = $derived(browserState.specialPageCount);
  const specialSearchPending = $derived(browserState.specialSearchPending);
  const recipeCount = (view: RecipeView) => browserState.recipeCount(view);
  function countFontSize(count: number): string {
    const length = count.toLocaleString().length;
    return `${length <= 3 ? 11 : length <= 5 ? 10 : length <= 7 ? 9 : 8}px`;
  }
  let recipeListWidth = $state(0);
  const oreCardWidth = $derived(browserState.oreCardWidth);
  $effect(() => {
    const columns = recipeListWidth >= oreCardWidth * 2 + 14 ? 2 : 1;
    untrack(() => browserState.setOreColumns(columns));
  });

  type ExportTarget = 'pane' | 'category';
  type ExportChoice = 'filtered' | 'all';
  let exportPrompt = $state<ExportTarget | null>(null);
  let exportWorking = $state(false);
  let exportError = $state('');

  function exportQuery(target: ExportTarget): string {
    if (target === 'category') return '';
    return browserState.showingSpecial ? browserState.specialQuery : browserState.recipeQuery;
  }

  function requestExport(target: ExportTarget) {
    trackEvent('data_export_clicked', {
      target,
      view: mode,
      kind: browserState.showingSpecial ? 'special' : 'recipes',
      dataset_version: repository.gtnhVersion,
    });
    exportError = '';
    if (target === 'category') {
      void performExport(target, 'all');
      return;
    }
    if (exportQuery(target).trim()) {
      exportPrompt = target;
      return;
    }
    void performExport(target, 'all');
  }

  function confirmExport(choice: ExportChoice) {
    const target = exportPrompt;
    exportPrompt = null;
    if (target) void performExport(target, choice);
  }

  async function performExport(target: ExportTarget, choice: ExportChoice) {
    if (exportWorking) return;
    exportWorking = true;
    exportError = '';
    const started = performance.now();
    const reportExport = (recordCount: number) =>
      trackEvent('data_export_completed', {
        target,
        choice,
        view: mode,
        recipe_type: browserState.type || 'all',
        record_count: recordCount,
        kind: browserState.showingSpecial ? 'special' : 'recipes',
        dataset_version: repository.gtnhVersion,
        duration_ms: Math.round(performance.now() - started),
      });
    const query = exportQuery(target);
    const applyFilter = choice === 'filtered' && query.trim().length > 0;
    try {
      if (target === 'category') {
        if (browserState.showingSpecial) {
          const viewType = specialTypes.find(
            (candidate) => candidate.id === browserState.specialType,
          );
          if (!viewType) return;
          const specialRepo = browserState.specialProvider();
          const loader = specialRepo.specialForAll ?? specialRepo.specialRecordsForAll;
          const records = loader ? await loader.call(specialRepo, mode, viewType.id) : [];
          const value = createSpecialExport({
            repository,
            selected,
            view: mode,
            scope: 'special-global',
            specialViewType: { id: viewType.id, label: viewType.label },
            records,
          });
          downloadBrowserExport(value, browserExportFilename(value));
          reportExport(value.records.length);
          return;
        }

        const records = recipeRecordsForExport(
          repository,
          browserState.allRecipes,
          null,
          '',
          false,
        );
        const value = createRecipeExport({
          repository,
          selected,
          view: mode,
          scope: 'pane',
          recipeType: null,
          records,
        });
        downloadBrowserExport(value, browserExportFilename(value));
        reportExport(value.records.length);
        return;
      }

      if (browserState.showingSpecial) {
        const viewType = specialTypes.find(
          (candidate) => candidate.id === browserState.specialType,
        );
        if (!viewType) return;
        const records = specialRecordsForExport(browserState.specialRecords, query, applyFilter);
        const value = createSpecialExport({
          repository,
          selected,
          view: mode,
          scope: browserState.showingGlobalSpecial ? 'special-global' : 'pane',
          specialViewType: { id: viewType.id, label: viewType.label },
          query,
          applied: applyFilter,
          records,
        });
        downloadBrowserExport(value, browserExportFilename(value));
        reportExport(value.records.length);
        return;
      }

      const activeRecipes = browserState.type
        ? browserState.allRecipes.filter((recipe) => recipeTabKey(recipe) === browserState.type)
        : browserState.allRecipes;
      const records = recipeRecordsForExport(repository, activeRecipes, null, query, applyFilter);
      const value = createRecipeExport({
        repository,
        selected,
        view: mode,
        scope: 'pane',
        recipeType: browserState.type || null,
        query,
        applied: applyFilter,
        records,
      });
      downloadBrowserExport(value, browserExportFilename(value));
      reportExport(value.records.length);
    } catch (error) {
      trackEvent('data_export_failed', { target, choice, dataset_version: repository.gtnhVersion });
      exportError = error instanceof Error ? error.message : String(error);
    } finally {
      exportWorking = false;
    }
  }
</script>

<nav class="view-tabs" aria-label="Item views">
  <button class="mc-button" class:active={mode === 'recipes'} onclick={() => setMode('recipes')}>
    Recipes {#if recipeCount('recipes') !== undefined}<span>{recipeCount('recipes')}</span>{/if}
  </button>
  <button class="mc-button" class:active={mode === 'usages'} onclick={() => setMode('usages')}>
    Usages {#if recipeCount('usages') !== undefined}<span>{recipeCount('usages')}</span>{/if}
  </button>
  {#if selected.machineCapabilities?.length}
    <button
      class="mc-button"
      class:active={mode === 'machineUsages'}
      onclick={() => setMode('machineUsages')}
    >
      Machine Usages
      {#if recipeCount('machineUsages') !== undefined}<span>{recipeCount('machineUsages')}</span
        >{/if}
    </button>
  {/if}
  {#if related.length > 0 || browserState.showingSpecial}
    <button
      class="mc-button category-export"
      type="button"
      onclick={() => requestExport('category')}
      disabled={itemDataLoading ||
        Boolean(itemDataError) ||
        exportWorking ||
        browserState.recipeLoading ||
        browserState.specialLoading}
      title={categoryExportLabel}
      aria-label={categoryExportLabel}
    >
      <svg class="export-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3v11m0 0 4-4m-4 4-4-4M5 20h14"></path>
      </svg>
    </button>
  {/if}
</nav>

{#if mode === 'recipes' && selected.productionOreDictionaryId}
  <div class="ore-production-note">
    No direct output exists for this exact item. Showing recipes which produce an interchangeable <button
      class="mc-button"
      onclick={() => navigate(selected.productionOreDictionaryId!, 'recipes')}
    >
      {selected.productionOreDictionaryId!.replace(/^o:/, '')}
    </button> member.
  </div>
{/if}

{#if tabs.length && mode !== 'machineUsages' && !repository.neiRegistry.available}
  <small class="legacy-order">This dataset uses the older tab order.</small>
{/if}
<div
  class="type-row"
  data-order={repository.neiRegistry.order}
  aria-busy={itemDataLoading ||
    browserState.itemDataLoading ||
    browserState.recipeLoading ||
    browserState.specialLoading}
>
  {#each tabs as tab (tab.kind + ':' + tab.key)}
    {@const special = tab.kind === 'special'}
    {@const activeTab = special
      ? browserState.specialType === tab.key
      : !browserState.showingSpecial && browserState.type === tab.key}
    {@const tabIcon = tab.iconId ? entryById.get(tab.iconId) : undefined}
    {@const texture = tab.handler && handlerIcons[tab.handler.class + '|' + tab.handler.name]}
    <button
      class="machine-tab"
      data-app-only={tab.appOnly ? 'true' : undefined}
      class:special-tab={special}
      class:active={activeTab}
      onclick={() =>
        special ? browserState.selectSpecialType(tab.key) : browserState.selectRecipeType(tab.key)}
      title={`${tab.label} (${tab.count})`}
      aria-label={tab.label}
    >
      <span class="machine-tab-icon">
        {#if texture}
          <img class="handler-icon" src={machineUiAsset(texture)} width="64" height="64" alt="" />
        {:else if tabIcon}
          <ItemIcon entry={tabIcon} size={64} spritePixels={64} selected={activeTab} />
        {:else}
          <span class="special-fallback">{tab.glyph ?? '✦'}</span>
        {/if}
        {#if !special || browserState.specialCount(mode, tab.key) !== undefined}
          <span
            class="machine-tab-count"
            style:font-size={countFontSize(tab.count)}
            aria-hidden="true">{tab.count.toLocaleString()}</span
          >
        {/if}
      </span>
      <small class:single-word={!/\s/.test(tab.label)}
        >{tab.label}{tab.appOnly ? ' (app only)' : ''}</small
      >
    </button>
  {/each}
</div>

<div class="pane-toolbar">
  {#if browserState.showingSpecial}
    <div class="recipe-search-block">
      <div class="recipe-search-wrap">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="6.5"></circle>
          <path d="m15.5 15.5 4 4"></path>
        </svg>
        <input
          bind:value={browserState.specialQuery}
          placeholder={`Filter ${browserState.specialTypeLabel} by item, dimension, or metadata…`}
          aria-label={`Filter ${browserState.specialTypeLabel}`}
        />
        {#if browserState.specialQuery}
          <button
            onclick={() => (browserState.specialQuery = '')}
            aria-label="Clear special-data filter"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m7 7 10 10M17 7 7 17"></path>
            </svg>
          </button>
        {/if}
      </div>
      <small
        >{specialSearchPending
          ? 'Filtering…'
          : `${specialSearchTotal.toLocaleString()} matching ${browserState.specialTypeLabel}`}</small
      >
    </div>
  {:else if related.length > 0}
    <div class="recipe-search-block">
      <div class="recipe-search-wrap">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="6.5"></circle>
          <path d="m15.5 15.5 4 4"></path>
        </svg>
        <input
          value={browserState.recipeQuery}
          oninput={(event) => updateRecipeQuery((event.currentTarget as HTMLInputElement).value)}
          placeholder={`Filter ${modeLabel} by item, mod, or metadata…`}
          aria-label={`Filter ${modeLabel}`}
        />
        {#if browserState.recipeQuery}
          <button onclick={() => updateRecipeQuery('')} aria-label="Clear recipe filter">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m7 7 10 10M17 7 7 17"></path>
            </svg>
          </button>
        {/if}
      </div>
      <small
        >{recipeSearchPending
          ? 'Filtering…'
          : `${recipeSearchTotal.toLocaleString()} matching ${modeLabel}`}</small
      >
    </div>
  {/if}
  <div class="export-actions">
    {#if paneExportAvailable}<button
        class="quiet-export"
        type="button"
        onclick={() => requestExport('pane')}
        disabled={itemDataLoading ||
          Boolean(itemDataError) ||
          exportWorking ||
          browserState.recipeLoading ||
          browserState.specialLoading}
        title={paneExportLabel}
        aria-label={paneExportLabel}
      >
        <svg class="export-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3v11m0 0 4-4m-4 4-4-4M5 20h14"></path>
        </svg>
      </button>{/if}
  </div>
  {#if exportError}<p class="export-error">Could not download JSON: {exportError}</p>{/if}
</div>

<div
  class="recipe-list"
  class:ore-diagrams={browserState.showingSpecial &&
    browserState.specialType === 'gt-ore-processing'}
  style:--ore-card-width={`${oreCardWidth}px`}
  bind:clientWidth={recipeListWidth}
>
  {#if itemDataError}
    <div class="no-recipes recipe-error" role="alert">
      <span aria-hidden="true">!</span>
      <b>Could not load this item</b>
      <p>{itemDataError}</p>
    </div>
  {:else if itemDataLoading || browserState.itemDataLoading}
    <div class="recipe-loading" role="status">
      <span class="spinner" aria-hidden="true"></span>
      <b>Loading {modeLabel}…</b>
      <div class="load-progress compact indeterminate" aria-hidden="true"><span></span></div>
    </div>
  {:else if browserState.showingSpecial && browserState.specialLoading && browserState.specialRecords.length === 0}
    <div
      class:partial={browserState.specialRecords.length > 0}
      class="recipe-loading"
      aria-live="polite"
    >
      <span class="spinner" aria-hidden="true"></span>
      <b>Loading {browserState.specialTypeLabel}…</b>
      <p>
        {browserState.specialTotalShards > 0
          ? `${browserState.specialLoadedShards} of ${browserState.specialTotalShards} special-data chunks`
          : 'Finding the NEI data needed for this item.'}
      </p>
      {#if browserState.specialTotalShards > 0}
        <div class="load-progress compact">
          <span
            style:width={`${(browserState.specialLoadedShards / browserState.specialTotalShards) * 100}%`}
          ></span>
        </div>
      {/if}
    </div>
  {:else if browserState.showingSpecial && browserState.specialError}
    <div class="no-recipes recipe-error">
      <span>!</span>
      <b>Could not load {browserState.specialTypeLabel}</b>
      <p>{browserState.specialError}</p>
      <button class="mc-button" onclick={() => browserState.refresh()}>Try again</button>
    </div>
  {:else if browserState.showingSpecial && specialSearchPending && visibleSpecialRecords.length === 0}
    <div class="recipe-loading partial" aria-live="polite">
      <span class="spinner" aria-hidden="true"></span>
      <b>Filtering {browserState.specialTypeLabel}…</b>
    </div>
  {:else if browserState.showingSpecial && visibleSpecialRecords.length === 0}
    <div class="no-recipes">
      <b
        >{browserState.specialFilter
          ? `No ${modeLabel} for ${browserState.specialTypeLabel} match your search.`
          : `No ${modeLabel} for ${browserState.specialTypeLabel} found.`}</b
      >
      <p>
        {browserState.specialFilter
          ? 'Try fewer terms or clear the filter.'
          : 'No entries in this tab match this item.'}
      </p>
    </div>
  {:else if browserState.showingSpecial}
    {#if browserState.specialLoading}
      <div class="recipe-loading partial" aria-live="polite">
        <span class="mini-spinner" aria-hidden="true"></span>
        <b>Loading more {browserState.specialTypeLabel}…</b>
        {#if browserState.specialTotalShards > 0}<small
            >{browserState.specialLoadedShards} of {browserState.specialTotalShards} chunks</small
          >{/if}
      </div>
    {/if}
    {#each visibleSpecialRecords as record (record.id)}
      <SpecialCard
        {record}
        handler={specialHandler}
        viewType={specialTypes.find((tab) => tab.id === browserState.specialType)}
        resolve={(id) => entryById.get(id)}
        {navigate}
        {questLinks}
        questLinksLoading={!questLinksReady}
        openQuest={(id) => {
          if (questLinks)
            openQuest(id, questLinks.data.version, questLinks.data.chapters[id]?.[0]?.id);
        }}
        showingGlobal={browserState.showingGlobalSpecial}
        showAll={() =>
          browserState.showingGlobalSpecial
            ? browserState.returnToItemSpecial()
            : browserState.enterSpecialGlobal()}
      />
    {/each}
    {#if specialSearchTotal > browserState.specialPageSize}
      <nav class="recipe-pagination" aria-label="Special data pages">
        <button
          class="mc-button"
          disabled={browserState.specialPage === 0}
          onclick={() => browserState.setSpecialPage(browserState.specialPage - 1)}>Previous</button
        >
        <span>
          {browserState.specialPage * browserState.specialPageSize + 1}–{Math.min(
            (browserState.specialPage + 1) * browserState.specialPageSize,
            specialSearchTotal,
          )}
          of {specialSearchTotal.toLocaleString()}
        </span>
        <button
          class="mc-button"
          disabled={browserState.specialPage >= specialPageCount - 1}
          onclick={() => browserState.setSpecialPage(browserState.specialPage + 1)}>Next</button
        >
      </nav>
    {/if}
  {:else if browserState.recipePreparing}
    <div class="recipe-loading" aria-live="polite">
      <span class="spinner" aria-hidden="true"></span>
      <b>Preparing recipes…</b>
    </div>
  {:else if browserState.recipeLoading && visibleRecipes.length === 0}
    <div class:partial={related.length > 0} class="recipe-loading" aria-live="polite">
      <span class="spinner" aria-hidden="true"></span>
      <b>Loading {modeLabel}…</b>
      <p>
        {browserState.recipeTotalShards > 0
          ? `${browserState.recipeLoadedShards} of ${browserState.recipeTotalShards} recipe chunks`
          : 'Finding the recipe data needed for this item.'}
      </p>
      {#if browserState.recipeTotalShards > 0}
        <div class="load-progress compact">
          <span
            style:width={`${(browserState.recipeLoadedShards / browserState.recipeTotalShards) * 100}%`}
          ></span>
        </div>
      {/if}
    </div>
  {:else if browserState.recipeError}
    <div class="no-recipes recipe-error">
      <span>!</span>
      <b>Could not load {modeLabel}</b>
      <p>{browserState.recipeError}</p>
      <button class="mc-button" onclick={() => browserState.refresh()}>Try again</button>
    </div>
  {:else if !browserState.recipeLoading && recipeSearchPending && visibleRecipes.length === 0}
    <div class="recipe-loading partial" aria-live="polite">
      <span class="spinner" aria-hidden="true"></span>
      <b>Filtering {modeLabel}…</b>
    </div>
  {:else if !browserState.recipeLoading && visibleRecipes.length === 0}
    <div class="no-recipes">
      <b
        >{browserState.recipeFilter
          ? `No ${modeLabel} match your search.`
          : `No ${modeLabel} found.`}</b
      >
      <p>
        {browserState.recipeFilter
          ? 'Try fewer terms or clear the filter.'
          : 'No entries match this item.'}
      </p>
    </div>
  {:else}
    {#if browserState.recipeLoading}
      <div class="recipe-loading partial recipe-progress" role="status">
        <span class="spinner" aria-hidden="true"></span>
        <b>Loading more {modeLabel}…</b>
        <small
          >{browserState.recipeLoadedShards} of {browserState.recipeTotalShards} recipe chunks</small
        >
      </div>
    {/if}
    {#each visibleRecipes as recipe (recipe.id)}
      <RecipeCard
        {recipe}
        title={repository.neiRegistry.handlerForRecipe(recipe)?.name}
        {navigate}
        resolve={(id) => entryById.get(id)}
      />
    {/each}
    {#if recipeSearchTotal > browserState.recipePageSize}
      <nav class="recipe-pagination" aria-label="Recipe pages">
        <button
          class="mc-button"
          disabled={browserState.recipePage === 0}
          onclick={() => browserState.setPage(browserState.recipePage - 1)}>Previous</button
        >
        <span>
          {browserState.recipePage * browserState.recipePageSize + 1}–{Math.min(
            (browserState.recipePage + 1) * browserState.recipePageSize,
            recipeSearchTotal,
          )}
          of {recipeSearchTotal.toLocaleString()}
        </span>
        <button
          class="mc-button"
          disabled={browserState.recipePage >= recipePageCount - 1}
          onclick={() => browserState.setPage(browserState.recipePage + 1)}>Next</button
        >
      </nav>
    {/if}
  {/if}
</div>

{#if exportPrompt}
  <div
    class="export-scrim"
    role="presentation"
    onclick={(event) => {
      if (event.currentTarget === event.target) exportPrompt = null;
    }}
  >
    <div class="export-dialog" role="dialog" aria-modal="true" aria-label="Choose JSON records">
      <button class="export-close" aria-label="Close" onclick={() => (exportPrompt = null)}
        >×</button
      >
      <p class="eyebrow">DOWNLOAD JSON</p>
      <h2>Choose records</h2>
      <div class="export-message">
        This export has an active filter: <pre class="export-filter">"{exportQuery(
            exportPrompt,
          )}"</pre>
        . Would you like to download only matching records or all records in this view?
      </div>
      <div class="export-choice-actions">
        <button class="mc-button primary" onclick={() => confirmExport('filtered')}
          >Filtered results</button
        >
        <button class="mc-button" onclick={() => confirmExport('all')}>All results</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .handler-icon {
    image-rendering: pixelated;
    max-width: 100%;
    height: auto;
  }
  .legacy-order {
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
  }
</style>
