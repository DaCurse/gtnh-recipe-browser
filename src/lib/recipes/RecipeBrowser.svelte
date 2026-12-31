<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import { createSearchReporter, trackEvent } from '../analytics';
  import {
    browserExportFilename,
    createRecipeExport,
    createSpecialExport,
    downloadBrowserExport,
    recipeRecordsForExport,
    specialRecordsForExport,
  } from '../export/browserExport';
  import type { DatasetRepository } from '../dataset/dataset';
  import { loadFailure } from '../dataset/loadDiagnostics';
  import ItemIcon from '../items/ItemIcon.svelte';
  import MachineUsagesGuide from './MachineUsagesGuide.svelte';
  import RecipeCard from './RecipeCard.svelte';
  import { countFontSize } from './countFontSize';
  import { oreDictionaryName } from '../items/oreDictionaryName';
  import { pageRange } from '../ui/pageRange';
  import EmptyState from '../ui/EmptyState.svelte';
  import LoadingProgress from '../ui/LoadingProgress.svelte';
  import Pager from '../ui/Pager.svelte';
  import ProgressBar from '../ui/ProgressBar.svelte';
  import SearchField from '../ui/SearchField.svelte';
  import DownloadWindow from './DownloadWindow.svelte';
  import type { DownloadChoice } from './downloadChoice';
  import { handlerIconUrl } from './neiHandlerArt';
  import SpecialCard from '../special/SpecialCard.svelte';
  import { RecipeBrowserState, recipeTabKey, type BrowserTab } from './recipeBrowserState.svelte';
  import { loadQuestLinks, type QuestLinksRepository } from '../questbook/linksRepository';
  import { isMultiblockView } from '../multiblocks/repository';
  import { discovered } from '../shell/featureDiscovery.svelte';
  import NewBlip from '../ui/NewBlip.svelte';
  import type { Multiblocks } from '../multiblocks/state.svelte';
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
    details,
    setSpecialNavigation,
    navigate,
    openQuest,
    retryItem,
    multiblocks,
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
    /** Text about the item that takes the place of its recipes. */
    details?: { open: boolean; show: () => void; text: Snippet };
    setSpecialNavigation: (specialType: string, specialScope: SpecialScope) => void;
    navigate: (id: string, view: RecipeView) => void;
    openQuest: (id: string, version: string, chapter?: string) => void;
    retryItem: () => void;
    multiblocks: Multiblocks;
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
        if (cancelled) return;
        questLinksReady = true;
        browserState.openLateSpecial();
      });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    if (multiblocks.ready) untrack(() => browserState.openLateSpecial());
  });

  const browserState = new RecipeBrowserState({
    repository: () => repository,
    selected: () => selected,
    catalogEntry: (id) => entryById.get(id),
    mode: () => mode,
    active: () => active,
    detailReady: () =>
      !itemDataLoading &&
      !itemDataError &&
      (specialType !== 'quests' || questLinksReady) &&
      (!isMultiblockView(specialType) || multiblocks.ready),
    extraSpecial: () => {
      void questLinksRevision;
      return [questLinks, multiblocks.repository].filter((extra) => extra !== undefined);
    },
    specialType: () => specialType,
    specialScope: () => specialScope,
    recipeFilter: () => recipeQuery,
    onSpecialNavigation: (nextType, nextScope) => setSpecialNavigation(nextType, nextScope),
  });

  function updateRecipeQuery(nextQuery: string) {
    typedFilter = nextQuery;
    browserState.recipeQuery = nextQuery;
    setRecipeQuery(nextQuery);
  }

  $effect(() => {
    const nextQuery = recipeQuery;
    if (nextQuery !== browserState.recipeQuery) browserState.recipeQuery = nextQuery;
  });
  const entryById = $derived(repository.catalogEntriesById);
  const related = $derived(itemDataLoading || itemDataError ? [] : browserState.related);
  const tabs = $derived.by(() => {
    if (itemDataLoading || itemDataError) return [];
    const all = browserState.tabs;
    // Tabs without recipes are known first, and would move once the recipes come.
    const early =
      browserState.recipeLoading &&
      !browserState.showingSpecial &&
      !all.some(({ kind }) => kind === 'recipes');
    return early ? [] : all;
  });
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
  /** It had a Machine Usages button. */
  const hadMachineUsages = $derived(
    Boolean(selected.machineCapabilities?.length) && repository.machineLists(selected).length > 0,
  );
  const modeTitle = $derived(mode[0]!.toUpperCase() + mode.slice(1));
  const specialSearchTotal = $derived(browserState.specialSearchTotal);
  const specialPageCount = $derived(browserState.specialPageCount);
  const reportFilter = createSearchReporter('recipe_filter_search');
  /** What the visitor typed, unlike a filter from a link or from an earlier page. */
  let typedFilter = $state('');
  const paneQuery = $derived(
    browserState.showingSpecial ? browserState.specialQuery : browserState.recipeQuery,
  );
  $effect(() => {
    if (typedFilter !== paneQuery) typedFilter = '';
  });
  $effect(() => {
    const special = browserState.showingSpecial;
    return reportFilter(
      typedFilter,
      '',
      {
        view: mode,
        ...(special && { special_type: browserState.specialType }),
        result_count: special ? specialSearchTotal : recipeSearchTotal,
      },
      special
        ? !browserState.specialLoading && !browserState.specialSearchPending
        : !browserState.recipeLoading && !recipeSearchPending,
    );
  });
  const recipeCount = (view: RecipeView) => browserState.recipeCount(view);

  /** Reports a tab that the visitor chose, unlike `special_viewed` for one that opened. */
  function reportTab({ kind, label, catalyst }: BrowserTab) {
    trackEvent('recipe_tab_opened', {
      tab: label,
      kind,
      view: mode,
      machine_recipes: catalyst ?? false,
      item_name: selected.name,
      dataset_version: repository.gtnhVersion,
    });
  }
  let recipeListWidth = $state(0);
  const oreCardWidth = $derived(browserState.oreCardWidth);
  $effect(() => {
    const columns = recipeListWidth >= oreCardWidth * 2 + 14 ? 2 : 1;
    untrack(() => browserState.setOreColumns(columns));
  });

  type ExportTarget = 'pane' | 'category';
  type ExportChoice = 'filtered' | 'all';
  type ExportOption = DownloadChoice & { target: ExportTarget; choice: ExportChoice };
  let exportOpen = $state(false);
  let exportWorking = $state(false);
  let exportError = $state('');
  /** A multiblock is a model, not a list of records. */
  const showsModel = $derived(
    browserState.showingSpecial && isMultiblockView(browserState.specialType),
  );
  const exportDisabled = $derived(
    showsModel ||
      itemDataLoading ||
      browserState.itemDataLoading ||
      Boolean(itemDataError) ||
      exportWorking ||
      browserState.recipeLoading ||
      browserState.specialLoading ||
      recipeSearchPending ||
      browserState.specialSearchPending,
  );
  const exportTitle = $derived(showsModel ? 'Multiblocks can’t be exported' : `Export ${mode}`);
  /** What can be saved from here, from the narrowest to everything. */
  const exportChoices = $derived.by(() => {
    const special = browserState.showingSpecial;
    const tab = special ? browserState.specialTypeLabel : activeLabel;
    const choices: ExportOption[] = [];
    if (paneQuery.trim()) {
      const count = special ? browserState.specialSearchTotal : recipeSearchTotal;
      if (count)
        choices.push({
          name: 'Matching only',
          filtered: true,
          count,
          target: 'pane',
          choice: 'filtered',
        });
    }
    if (special) {
      if (!browserState.showingGlobalSpecial && browserState.specialRecords.length)
        choices.push({
          name: tab!,
          note: `Only for ${selected.name}`,
          count: browserState.specialRecords.length,
          target: 'pane',
          choice: 'all',
        });
      choices.push({
        name: `All ${tab}`,
        note: 'For every item',
        count: specialTypes.find((type) => type.id === browserState.specialType)?.recordCount,
        target: 'category',
        choice: 'all',
      });
    } else {
      const recipeTabs = tabs.filter((candidate) => candidate.kind === 'recipes');
      if (tab && recipeTabs.length > 1)
        choices.push({
          name: `${tab} only`,
          note: 'The open tab',
          count: recipeTabs.find((candidate) => candidate.key === browserState.type)?.count,
          target: 'pane',
          choice: 'all',
        });
      choices.push({
        name: 'Everything',
        note: `All ${mode} for ${selected.name}`,
        count: browserState.recipeTotal,
        // With a single tab, the file says which one it holds.
        target: recipeTabs.length > 1 ? 'category' : 'pane',
        choice: 'all',
      });
    }
    return choices;
  });

  function requestExport() {
    exportError = '';
    if (exportChoices.length === 1) save(exportChoices[0]!.target, exportChoices[0]!.choice);
    else exportOpen = true;
  }

  function save(target: ExportTarget, choice: ExportChoice) {
    exportOpen = false;
    trackEvent('data_export_clicked', {
      target,
      view: mode,
      kind: browserState.showingSpecial ? 'special' : 'recipes',
      dataset_version: repository.gtnhVersion,
    });
    void performExport(target, choice);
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
        recipe_type: browserState.recipeType || 'all',
        record_count: recordCount,
        kind: browserState.showingSpecial ? 'special' : 'recipes',
        dataset_version: repository.gtnhVersion,
        duration_ms: Math.round(performance.now() - started),
      });
    const query = target === 'category' ? '' : paneQuery;
    const applyFilter = choice === 'filtered' && query.trim().length > 0;
    try {
      if (target === 'category') {
        if (browserState.showingSpecial) {
          const viewType = specialTypes.find(
            (candidate) => candidate.id === browserState.specialType,
          );
          if (!viewType) return;
          const records =
            (await browserState.specialProvider().specialForAll?.(mode, viewType.id)) ?? [];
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

        // Loading can take a while, and another item can be opened meanwhile.
        const source = { repository, selected, view: mode };
        const recipes = await browserState.everyRecipe();
        const records = recipeRecordsForExport(source.repository, recipes, null, '', false);
        const value = createRecipeExport({
          ...source,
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
        recipeType: browserState.recipeType || null,
        query,
        applied: applyFilter,
        records,
      });
      downloadBrowserExport(value, browserExportFilename(value));
      reportExport(value.records.length);
    } catch (error) {
      trackEvent('data_export_failed', {
        target,
        choice,
        dataset_version: repository.gtnhVersion,
        ...loadFailure(error),
      });
      exportError = error instanceof Error ? error.message : String(error);
    } finally {
      exportWorking = false;
    }
  }
</script>

<nav class="view-tabs" aria-label="Item views">
  <button
    class="mc-button"
    data-view="recipes"
    class:active={mode === 'recipes' && !details?.open}
    onclick={() => setMode('recipes')}
  >
    Recipes {#if recipeCount('recipes') !== undefined}<span>{recipeCount('recipes')}</span>{/if}
    {#if details && !discovered['topic-recipes']}<NewBlip />{/if}
  </button>
  <button
    class="mc-button"
    data-view="usages"
    class:active={mode === 'usages' && !details?.open}
    onclick={() => setMode('usages')}
  >
    Usages {#if recipeCount('usages') !== undefined}<span>{recipeCount('usages')}</span>{/if}
    {#if details && !discovered['topic-usages']}<NewBlip />{/if}
  </button>
  {#if details}
    <button
      class="mc-button"
      data-view="details"
      class:active={details.open}
      onclick={() => details.show()}>Info</button
    >
  {/if}
  {#if related.length > 0 || browserState.showingSpecial}
    <button
      class="mc-button icon-button category-export"
      type="button"
      onclick={requestExport}
      disabled={exportDisabled}
      title={exportTitle}
      aria-label={exportTitle}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3v11m0 0 4-4m-4 4-4-4M5 20h14"></path>
      </svg>
    </button>
  {/if}
</nav>
{@render details?.text()}
{#if active && !details?.open && !itemDataLoading && hadMachineUsages}
  {#key selected.id}
    <MachineUsagesGuide
      {browserState}
      {mode}
      {setMode}
      tiered={selected.machineCapabilities!.some(({ maxVoltageTier }) => maxVoltageTier != null)}
    />
  {/key}
{/if}
{#if exportError}
  <p class="pane-note" role="alert">The download didn’t work. {exportError}</p>
{/if}
{#if mode === 'recipes' && selected.productionOreDictionaryId}
  <p class="pane-note ore-production-note">
    Nothing makes this exact item. Showing recipes for any <button
      class="symbol"
      onclick={() => navigate(selected.productionOreDictionaryId!, 'recipes')}
      >{oreDictionaryName(selected.productionOreDictionaryId!)}</button
    >.
  </p>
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
    {@const texture = handlerIconUrl(tab.handler)}
    <button
      class="machine-tab"
      data-app-only={tab.appOnly ? 'true' : undefined}
      class:special-tab={special}
      class:active={activeTab}
      onclick={() => {
        if (!activeTab) reportTab(tab);
        if (special) browserState.selectSpecialType(tab.key);
        else browserState.selectRecipeType(tab.key);
      }}
      title={`${tab.label} (${tab.count})`}
      aria-label={tab.label}
    >
      <span class="machine-tab-icon">
        {#if texture}
          <span class="machine-tab-slot"><img src={texture} alt="" /></span>
        {:else if tabIcon}
          <ItemIcon entry={tabIcon} size={64} spritePixels={64} selected={activeTab} />
        {:else}
          <span class="machine-tab-slot">{tab.glyph ?? '✦'}</span>
        {/if}
        {#if !special || browserState.specialCount(mode, tab.key) !== undefined}
          <span
            class="machine-tab-count"
            style:font-size={countFontSize(tab.count)}
            aria-hidden="true">{tab.count.toLocaleString()}</span
          >
        {/if}
      </span>
      <small class:single-word={!/\s/.test(tab.label)}>{tab.label}</small>
    </button>
  {/each}
</div>

{#snippet matchCount(
  total: number,
  loading: boolean,
  filtered: boolean,
  progress: number | undefined,
  noun: string,
)}
  <!-- With nothing listed yet, the list below says what is going on. Both lines always take
    their space, so recipes stay put when loading ends. -->
  <small
    >{total
      ? `${total.toLocaleString()} ${filtered ? 'matching ' : ''}${noun}${loading ? ' so far' : ''}`
      : ''}</small
  >
  <div class="pane-progress">
    {#if loading && total}<ProgressBar thin label={`Loading ${noun}`} value={progress} />{/if}
  </div>
{/snippet}

{#if browserState.showingSpecial || related.length > 0}
  <div class="pane-toolbar">
    {#if browserState.showingSpecial}
      <SearchField
        bind:value={
          () => browserState.specialQuery,
          (next) => {
            typedFilter = next;
            browserState.specialQuery = next;
          }
        }
        placeholder={`Filter ${browserState.specialTypeLabel}`}
        label={`Filter ${browserState.specialTypeLabel}`}
        clearLabel="Clear filter"
      />
      {@render matchCount(
        specialSearchTotal,
        browserState.specialLoading,
        Boolean(browserState.specialFilter),
        browserState.specialTotalShards
          ? (100 * browserState.specialLoadedShards) / browserState.specialTotalShards
          : undefined,
        specialSearchTotal === 1 ? 'result' : 'results',
      )}
    {:else}
      <SearchField
        bind:value={() => browserState.recipeQuery, updateRecipeQuery}
        placeholder={`Filter ${mode}`}
        label={`Filter ${mode}`}
        clearLabel="Clear filter"
      />
      {@render matchCount(
        recipeSearchTotal,
        browserState.recipeLoading,
        Boolean(browserState.answeredQuery),
        browserState.recipeTotalShards
          ? (100 * browserState.recipeLoadedShards) / browserState.recipeTotalShards
          : undefined,
        recipeSearchTotal === 1 ? mode.slice(0, -1) : mode,
      )}
    {/if}
  </div>
{/if}

<div
  class="recipe-list"
  class:ore-diagrams={browserState.showingSpecial &&
    browserState.specialType === 'gt-ore-processing'}
  style:--ore-card-width={`${oreCardWidth}px`}
  bind:clientWidth={recipeListWidth}
>
  {#if itemDataError}
    <EmptyState
      error
      title="This item didn’t load"
      text="Check your connection and try again."
      details={itemDataError}
      retry={retryItem}
    />
  {:else if itemDataLoading || browserState.itemDataLoading}
    <div class="recipe-loading"><LoadingProgress title={`Loading ${mode}…`} /></div>
  {:else if browserState.showingSpecial && browserState.specialLoading && browserState.specialRecords.length === 0}
    <div class="recipe-loading">
      <LoadingProgress
        title={`Loading ${browserState.specialTypeLabel}…`}
        progress={browserState.specialTotalShards
          ? (100 * browserState.specialLoadedShards) / browserState.specialTotalShards
          : undefined}
      />
    </div>
  {:else if browserState.showingSpecial && browserState.specialError}
    <EmptyState
      error
      title={`${browserState.specialTypeLabel} didn’t load`}
      text="Check your connection and try again."
      details={browserState.specialError}
      retry={() => browserState.refresh()}
    />
  {:else if browserState.showingSpecial && visibleSpecialRecords.length === 0}
    {#if browserState.specialFilter}
      <EmptyState title="Nothing matches" text="Try fewer words or clear the filter." />
    {:else}
      <EmptyState
        title="Nothing here"
        text={`This item has no ${browserState.specialTypeLabel}.`}
      />
    {/if}
  {:else if browserState.showingSpecial}
    {#each visibleSpecialRecords as record (record.id)}
      <SpecialCard
        {record}
        itemId={selected.id}
        handler={specialHandler}
        viewType={specialTypes.find((tab) => tab.id === browserState.specialType)}
        resolve={(id) => entryById.get(id) ?? questLinks?.items.get(id)}
        navigate={(id, view) => navigate(questLinks?.destination(id) ?? id, view)}
        multiblocks={multiblocks.repository}
        filter={browserState.specialFilter}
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
      <div class="recipe-pagination">
        <Pager
          page={browserState.specialPage}
          pages={specialPageCount}
          label="Result pages"
          text={pageRange(
            browserState.specialPage,
            browserState.specialPageSize,
            specialSearchTotal,
          )}
          change={(page) => browserState.setSpecialPage(page)}
        />
      </div>
    {/if}
  {:else if browserState.recipePreparing}
    <div class="recipe-loading"><LoadingProgress title={`Loading ${mode}…`} /></div>
  {:else if browserState.recipeLoading && visibleRecipes.length === 0}
    <div class="recipe-loading">
      <LoadingProgress
        title={`Loading ${mode}…`}
        progress={browserState.recipeTotalShards
          ? (100 * browserState.recipeLoadedShards) / browserState.recipeTotalShards
          : undefined}
      />
    </div>
  {:else if browserState.recipeError}
    <EmptyState
      error
      title={`${modeTitle} didn’t load`}
      text="Check your connection and try again."
      details={browserState.recipeError}
      retry={() => browserState.refresh()}
    />
  {:else if (recipeSearchPending && browserState.answeredQuery === undefined) || (!tabs.length && !(questLinksReady && multiblocks.ready))}
    <div class="recipe-loading"><LoadingProgress title={`Loading ${mode}…`} /></div>
  {:else if !tabs.length && multiblocks.error}
    <EmptyState
      error
      title={`${modeTitle} didn’t load`}
      text="Check your connection and try again."
      details={multiblocks.error}
      retry={() => multiblocks.retry()}
    />
  {:else if visibleRecipes.length === 0}
    {#if browserState.recipeFilter}
      <EmptyState title={`No ${mode} match`} text="Try fewer words or clear the filter." />
    {:else}
      <EmptyState
        title={`No ${mode}`}
        text={mode === 'recipes' ? 'Nothing makes this item.' : 'Nothing uses this item.'}
      />
    {/if}
  {:else}
    {#each visibleRecipes as recipe (recipe.id)}
      <RecipeCard {recipe} title={recipe.tabLabel} {navigate} resolve={(id) => entryById.get(id)} />
    {/each}
    {#if recipeSearchTotal > browserState.recipePageSize}
      <div class="recipe-pagination">
        <Pager
          page={browserState.recipePage}
          pages={recipePageCount}
          label="Recipe pages"
          text={pageRange(browserState.recipePage, browserState.recipePageSize, recipeSearchTotal)}
          change={(page) => browserState.setPage(page)}
        />
      </div>
    {/if}
  {/if}
</div>

{#if exportOpen}
  <DownloadWindow
    title={exportTitle}
    entry={selected}
    version={repository.gtnhVersion}
    filter={paneQuery.trim()}
    choices={exportChoices}
    unit={browserState.showingSpecial ? ['entry', 'entries'] : ['recipe', 'recipes']}
    close={() => (exportOpen = false)}
    download={(option) => save(option.target, option.choice)}
  />
{/if}

<style>
  .view-tabs {
    max-width: 1020px;
    margin: 29px auto 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
  }
  .view-tabs button {
    position: relative;
    flex: 0 0 auto;
  }
  .view-tabs .category-export {
    margin-left: auto;
  }
  /* A quiet line about what the page shows. */
  .pane-note {
    max-width: 1020px;
    margin: 8px auto 0;
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
    line-height: 1.6;
  }
  .pane-note button {
    border: 0;
    color: var(--color-selected);
    font-size: inherit;
    line-height: inherit;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }
  .pane-toolbar {
    max-width: 1020px;
    margin: 0 auto 8px;
  }
  .pane-toolbar > small {
    display: block;
    min-height: 16px;
    margin: 8px 2px 0;
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
    line-height: 16px;
  }
  .pane-progress {
    height: 6px;
    margin-top: 6px;
  }
  .recipe-list.ore-diagrams {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--ore-card-width)), 1fr));
    justify-items: center;
  }
  .recipe-list.ore-diagrams > :global(.special-card) {
    justify-self: center;
  }
  .recipe-list.ore-diagrams > .recipe-pagination {
    grid-column: 1/-1;
  }
  .recipe-loading {
    grid-column: 1/-1;
    min-width: 0;
  }
  .recipe-pagination {
    grid-column: 1/-1;
    margin-top: 10px;
  }
  @media (max-width: 800px) {
    .view-tabs {
      margin-top: 20px;
      position: sticky;
      top: -12px;
      z-index: 3;
      background-color: var(--color-surface-deep);
      background-image: var(--page-background);
    }
    .type-row {
      position: sticky;
      top: 40px;
      z-index: 3;
      margin: 0 auto;
      padding: 10px 0 24px;
      background-color: var(--color-surface-deep);
      background-image: var(--page-background);
      /* Recipes fade out as they pass under the row. */
      mask-image: linear-gradient(black calc(100% - 24px), transparent);
    }
  }
</style>
