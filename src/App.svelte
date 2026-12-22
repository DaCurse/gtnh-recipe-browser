<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { trackEvent } from './lib/analytics';
  import {
    classifyDatasetLoadError,
    datasetLoadErrorName,
    datasetLoadStage,
  } from './lib/dataset/loadDiagnostics';
  import { initializeShellUpdate } from './lib/shell/shellUpdate';
  import AppHeader from './lib/shell/AppHeader.svelte';
  import Feedback from './lib/feedback/Feedback.svelte';
  import ApplicationState from './lib/shell/ApplicationState.svelte';
  import CatalogPane from './lib/catalog/CatalogPane.svelte';
  import DatasetManager from './lib/dataset/DatasetManager.svelte';
  import { DatasetManagerState } from './lib/dataset/datasetManagerState.svelte';
  import ItemOverview from './lib/items/ItemOverview.svelte';
  import RecipeBrowser from './lib/recipes/RecipeBrowser.svelte';
  import AppFooter from './lib/shell/AppFooter.svelte';
  import LandingPage from './lib/landing/LandingPage.svelte';
  let finderModule: Promise<typeof import('./lib/finder/RecipeFinder.svelte')> | undefined;
  const loadFinder = () => (finderModule ??= import('./lib/finder/RecipeFinder.svelte'));
  import PrimaryNavigation from './lib/shell/PrimaryNavigation.svelte';
  let questModule: Promise<typeof import('./lib/questbook/QuestBrowser.svelte')> | undefined;
  const loadQuests = () => (questModule ??= import('./lib/questbook/QuestBrowser.svelte'));
  import QuestPreviewLayer from './lib/questbook/QuestPreviewLayer.svelte';
  import {
    releaseKeyboardModifiers,
    updateKeyboardModifiers,
  } from './lib/ui/keyboardModifiers.svelte';
  import { questbook } from './lib/questbook/state.svelte';
  import ItemTouchOverlay from './lib/items/ItemTouchOverlay.svelte';
  import { clearItemTouch, itemTouchState } from './lib/items/itemTouch.svelte';
  import type { RecipeConstraints } from './lib/finder/recipeFinder';
  import { DatasetRepository } from './lib/dataset/dataset';
  import { provideCatalogEntrySource, useCatalogEntry } from './lib/items/catalogEntryLoad.svelte';
  import BackIcon from './lib/ui/BackIcon.svelte';
  import EmptyState from './lib/ui/EmptyState.svelte';
  import LoadingProgress from './lib/ui/LoadingProgress.svelte';
  import { clearIconSheetCache } from './lib/items/iconCache';
  import { createSpecialContextEntry } from './lib/special/specialContext';
  import {
    finderFromUrl,
    finderUrl,
    catalogSearchFromUrl,
    catalogSearchUrl,
    itemListUrl,
    recipeFilterFromUrl,
    recipeFilterUrl,
    recipeViewFromUrl,
    recipeViewUrlValue,
    specialNavigationFromUrl,
    specialNavigationUrl,
  } from './lib/shell/navigation';
  import { resolveConstraints, resolveItemId } from './lib/items/itemSpellings';
  import type { CatalogEntry, RecipeView, SpecialScope } from './lib/types';

  let datasetLoadSequence = 0;
  let repository = $state<DatasetRepository | null>(null);
  provideCatalogEntrySource(() =>
    questsOpen && questbook.repository ? questbook.repository : repository,
  );
  $effect(() => {
    void repository;
    void selectedId;
    void landingOpen;
    void finderOpen;
    void questsOpen;
    void detailsOpen;
    void query;
    untrack(() => {
      clearItemTouch();
      itemTouchState.menu = undefined;
    });
  });
  let datasetVersion = $state('…');
  let datasetStatus = $state<'loading' | 'ready' | 'error'>('loading');
  let datasetError = $state('');
  let datasetProgress = $state(0);
  let datasetStage = $state('Starting');
  let loadTargetDatasetId = $state<string>();
  let loadTargetVersion = $state<string>();
  let loadPreserveSelection = $state(false);
  function isLanding(params: URLSearchParams) {
    return !params.has('page') && !params.has('item') && !params.has('search');
  }
  let landingOpen = $state(isLanding(new URLSearchParams(location.search)));
  let finderDiscovered = $state(false);
  let questsOpen = $state(new URLSearchParams(location.search).get('page') === 'quests');
  let questsDiscovered = $state(false);
  function showQuests(destination?: { id: string; version: string; chapter?: string }) {
    const returnTo = location.href;
    questsDiscovered = true;
    try {
      localStorage.setItem('gtnh-quests-discovered', '1');
    } catch {
      /* Optional discovery state. */
    }
    landingOpen = false;
    finderOpen = false;
    questsOpen = true;
    detailsOpen = false;
    query = '';
    recipeQuery = '';
    if (destination) {
      questbook.questId = destination.id;
      questbook.chapterId = destination.chapter ?? '';
    }
    const url = questbook.url(location.href);
    if (destination) url.searchParams.set('quest-version', destination.version);
    history.pushState(
      { route: 'quests', ...(destination ? { questReturnTo: returnTo } : {}) },
      '',
      url,
    );
  }
  function acknowledgeFinder() {
    finderDiscovered = true;
    try {
      localStorage.setItem('gtnh-finder-discovered', '1');
    } catch {
      /* Storage is optional. */
    }
  }
  function showLanding() {
    landingOpen = true;
    questsOpen = false;
    finderOpen = false;
    detailsOpen = false;
    query = '';
    recipeQuery = '';
    const url = new URL(location.href);
    const version = url.searchParams.get('version');
    url.search = '';
    if (version) url.searchParams.set('version', version);
    history.pushState({ route: 'home' }, '', url);
  }
  function catalogUrl(base: string | URL): URL {
    const url = itemListUrl(base);
    url.searchParams.set('page', 'items');
    return url;
  }
  let finderOpen = $state(false);
  let finderMode = $state<'recipes' | 'chain'>('recipes');
  let finderConstraints = $state<RecipeConstraints>({ inputs: [], outputs: [] });
  let query = $state('');
  let recipeQuery = $state('');
  let navigationUrlReady = $state(false);
  let selectedId = $state('');
  let mode = $state<RecipeView>('recipes');
  let specialType = $state('');
  let specialScope = $state<SpecialScope>('item');
  let detailsOpen = $state(false);
  let shellUpdating = $state(false);
  let sidebarWidth = $state(410);
  let sidebarResizing = $state(false);
  let searchInput = $state<HTMLInputElement>();
  const selection = useCatalogEntry(() => (detailsOpen ? selectedId : undefined));
  const itemDataLoading = $derived(selection.loading);
  const itemDataError = $derived(selection.error);

  const navigationBase = $derived.by(() => {
    const url = catalogSearchUrl(location.href, query);
    if (repository) url.searchParams.set('version', repository.datasetId);
    return url;
  });
  const entryById = $derived(repository?.catalogEntriesById ?? new Map<string, CatalogEntry>());
  const selected = $derived(selection.entry ?? entryById.get(selectedId));
  const specialContextViewType = $derived(
    specialScope === 'all'
      ? repository?.specialViewTypes.find((viewType) => viewType.id === specialType)
      : undefined,
  );
  const specialContextServiceIcon = $derived(
    specialContextViewType?.serviceIconId
      ? repository?.specialServiceIcons.find(
          (icon) => icon.id === specialContextViewType.serviceIconId,
        )
      : undefined,
  );
  const specialContextIconEntry = $derived(
    specialContextServiceIcon?.goodsId
      ? entryById.get(specialContextServiceIcon.goodsId)
      : undefined,
  );
  const itemOverviewSelected = $derived(
    selected && specialContextViewType
      ? createSpecialContextEntry(
          selected,
          specialContextViewType,
          specialContextServiceIcon,
          specialContextIconEntry,
        )
      : selected,
  );

  $effect(() => {
    if (!navigationUrlReady) return;
    const url = catalogSearchUrl(location.href, query);
    if (url.search === location.search) return;
    history.replaceState({ id: selectedId }, '', url);
  });

  $effect(() => {
    if (!navigationUrlReady) return;
    const url = recipeFilterUrl(location.href, recipeQuery);
    if (url.search === location.search) return;
    history.replaceState({ id: selectedId }, '', url);
  });

  let analyticsPage = '';
  let analyticsItem = '';
  $effect(() => {
    if (!navigationUrlReady) return;
    const linkedItem = new URLSearchParams(location.search).get('item');
    const itemPage = detailsOpen || (!repository && Boolean(linkedItem));
    const screen = landingOpen
      ? 'landing'
      : questsOpen
        ? 'quests'
        : finderOpen
          ? finderMode === 'chain'
            ? 'chain'
            : 'finder'
          : itemPage
            ? 'item'
            : 'catalog';
    const key = [
      screen,
      screen === 'item' ? selectedId || linkedItem : '',
      screen === 'item' ? mode : '',
    ].join('|');
    if (key !== analyticsPage) {
      analyticsPage = key;
      trackEvent(
        '$pageview',
        repository ? { screen, dataset_version: repository.gtnhVersion } : { screen },
      );
    }
    if (screen === 'item' && detailsOpen && selected && repository) {
      const itemKey = [repository.datasetId, selected.id, mode].join('|');
      if (itemKey === analyticsItem) return;
      analyticsItem = itemKey;
      trackEvent('item_viewed', {
        item_id: selected.id,
        item_name: selected.name,
        view: mode,
        dataset_version: repository.gtnhVersion,
      });
    } else analyticsItem = '';
  });

  const datasetManager = new DatasetManagerState({
    getRepository: () => repository,
    validateRepository,
    loadDataset: (version, preserveSelection) =>
      loadDataset(version.datasetId, preserveSelection, version.gtnhVersion),
  });
  function select(id: string, push = true, nextMode: RecipeView = 'recipes') {
    landingOpen = false;
    questsOpen = false;
    finderOpen = false;
    mode = nextMode;
    selectedId = id;
    specialType = '';
    specialScope = 'item';
    if (push) recipeQuery = '';
    detailsOpen = true;
    if (push) {
      const url = itemListUrl(location.href);
      url.searchParams.set('item', id);
      url.searchParams.set('view', recipeViewUrlValue(mode));
      url.searchParams.delete('special');
      url.searchParams.delete('special-scope');
      url.searchParams.delete('recipe-filter');
      history.pushState({ id }, '', url);
    }
  }

  function setMode(next: RecipeView) {
    mode = next;
    specialType = '';
    specialScope = 'item';
    recipeQuery = '';
    const url = new URL(location.href);
    url.searchParams.set('view', recipeViewUrlValue(mode));
    url.searchParams.delete('special');
    url.searchParams.delete('special-scope');
    url.searchParams.delete('recipe-filter');
    history.replaceState({ id: selectedId }, '', url);
  }

  function setSpecialNavigation(nextType: string, nextScope: SpecialScope) {
    specialType = nextType;
    specialScope = nextType ? nextScope : 'item';
    recipeQuery = '';
    const url = specialNavigationUrl(location.href, specialType, specialScope);
    url.searchParams.delete('recipe-filter');
    history.replaceState({ id: selectedId }, '', url);
  }

  function setRecipeQuery(nextQuery: string) {
    if (navigationUrlReady) recipeQuery = nextQuery;
  }

  function showItemList(clearSearch = false) {
    const wasFinder = finderOpen || landingOpen || questsOpen;
    landingOpen = false;
    questsOpen = false;
    finderOpen = false;
    detailsOpen = false;
    const nextQuery = clearSearch ? '' : query;
    if (clearSearch) query = nextQuery;
    recipeQuery = '';
    const url = catalogSearchUrl(catalogUrl(location.href), nextQuery);
    if (wasFinder) history.pushState({ route: 'items' }, '', url);
    else history.replaceState({ route: 'items' }, '', url);
  }

  function showFinder(next = finderConstraints) {
    landingOpen = false;
    questsOpen = false;
    acknowledgeFinder();
    finderOpen = true;
    detailsOpen = false;
    recipeQuery = '';
    finderConstraints = next;
    history.pushState({ route: 'finder' }, '', finderUrl(location.href, next, finderMode));
  }

  function diagnostic(error: unknown): string {
    if (error instanceof Error) return error.stack || error.message;
    return String(error);
  }

  function validateRepository(loaded: DatasetRepository) {
    if (!loaded.entries.some((entry) => entry.searchable !== false)) {
      throw new Error('The verified catalog does not contain any searchable items or fluids');
    }
  }

  async function applyRepository(loaded: DatasetRepository, preserveSelection: boolean) {
    const linkedId = new URLSearchParams(location.search).get('item');
    const wantedId = preserveSelection ? selectedId : linkedId;
    const goods = loaded.catalogEntriesById;
    const preferredId = wantedId && (await resolveItemId(wantedId, goods));
    const constraints = await resolveConstraints(finderConstraints, goods);
    repository = loaded;
    datasetVersion = loaded.gtnhVersion;
    finderConstraints = constraints;
    selectedId =
      preferredId && loaded.entries.some((entry) => entry.id === preferredId)
        ? preferredId
        : (loaded.entries.find((entry) => entry.searchable !== false)?.id ??
          loaded.entries[0]?.id ??
          '');
    if (preserveSelection && preferredId !== selectedId) detailsOpen = false;
    if (!preserveSelection) detailsOpen = Boolean(preferredId && preferredId === selectedId);
    // The same item under another ID is not another page view.
    if (detailsOpen && wantedId)
      analyticsPage = analyticsPage.replace(`|${wantedId}|`, `|${selectedId}|`);
    const linkedSpecial = specialNavigationFromUrl(location.href);
    specialType = detailsOpen ? linkedSpecial.specialType : '';
    specialScope = detailsOpen ? linkedSpecial.specialScope : 'item';
    if (mode === 'machineUsages') {
      specialType = '';
      specialScope = 'item';
    }
    const url = new URL(location.href);
    url.searchParams.set('version', loaded.datasetId);
    if (!detailsOpen) {
      recipeQuery = '';
      url.searchParams.delete('item');
      url.searchParams.delete('view');
      url.searchParams.delete('special');
      url.searchParams.delete('special-scope');
      url.searchParams.delete('recipe-filter');
    } else {
      url.searchParams.set('item', selectedId);
      url.searchParams.set('view', recipeViewUrlValue(mode));
      const normalizedSpecial = specialNavigationUrl(url, specialType, specialScope);
      url.search = normalizedSpecial.search;
    }
    history.replaceState(detailsOpen ? { id: selectedId } : { route: 'items' }, '', url);
  }

  async function loadDataset(
    targetDatasetId?: string,
    preserveSelection = false,
    expectedVersion?: string,
  ): Promise<boolean> {
    const analyticsStarted = performance.now();
    datasetLoadSequence++;
    const linkedDatasetId =
      targetDatasetId ?? new URLSearchParams(location.search).get('version') ?? undefined;
    loadTargetDatasetId = linkedDatasetId;
    loadTargetVersion = expectedVersion;
    loadPreserveSelection = preserveSelection;
    datasetStatus = 'loading';
    datasetError = '';
    datasetProgress = 0;
    datasetStage = 'Starting';
    const previousRepository = repository;
    repository = null;
    if (!preserveSelection) selectedId = '';
    datasetVersion = expectedVersion ?? '…';
    try {
      const loaded = await DatasetRepository.load(
        linkedDatasetId,
        ({ percent, stage, gtnhVersion }) => {
          if (gtnhVersion) datasetVersion = gtnhVersion;
          datasetProgress = percent;
          datasetStage = stage;
        },
        previousRepository ?? undefined,
        targetDatasetId === undefined,
      );
      validateRepository(loaded);
      await loaded.activate();
      await applyRepository(loaded, preserveSelection);
      clearIconSheetCache(
        new Set(
          loaded.entries
            .map((entry) => entry.icon?.sha256)
            .filter((sha256): sha256 is string => sha256 !== undefined),
        ),
        loaded.datasetId,
      );
      datasetStatus = 'ready';
      trackEvent('dataset_loaded', {
        dataset_version: loaded.gtnhVersion,
        duration_ms: Math.round(performance.now() - analyticsStarted),
        cached_catalog: loaded.restoredFromPreparedCache,
      });
      await datasetManager.refreshAvailability();
      return true;
    } catch (error) {
      const online = navigator.onLine !== false;
      trackEvent('dataset_load_failed', {
        duration_ms: Math.round(performance.now() - analyticsStarted),
        failure: classifyDatasetLoadError(error, online),
        error_name: datasetLoadErrorName(error),
        stage: datasetLoadStage(datasetStage),
        progress: datasetProgress,
        online,
      });
      console.error('Unable to load the GTNH dataset', error);
      datasetError = diagnostic(error);
      datasetStatus = 'error';
      return false;
    }
  }

  onMount(() => {
    const params = new URLSearchParams(location.search);
    try {
      finderDiscovered = localStorage.getItem('gtnh-finder-discovered') === '1';
    } catch {
      /* Storage is optional. */
    }
    try {
      questsDiscovered = localStorage.getItem('gtnh-quests-discovered') === '1';
    } catch {
      /* Storage is optional. */
    }
    questsOpen = params.get('page') === 'quests';
    if (questsOpen) {
      questsDiscovered = true;
      try {
        localStorage.setItem('gtnh-quests-discovered', '1');
      } catch {
        /* Optional discovery. */
      }
    }
    landingOpen = isLanding(params);
    finderMode = params.get('finder-mode') === 'chain' ? 'chain' : 'recipes';
    const linkedFinder = finderFromUrl(params);
    finderOpen = linkedFinder !== null;
    if (linkedFinder) finderConstraints = linkedFinder;
    query = catalogSearchFromUrl(params);
    recipeQuery = recipeFilterFromUrl(params);
    navigationUrlReady = true;
    mode = recipeViewFromUrl(params.get('view'));
    const linkedSpecial = specialNavigationFromUrl(params);
    specialType = linkedSpecial.specialType;
    specialScope = linkedSpecial.specialScope;
    const handlePopState = () => {
      const currentParams = new URLSearchParams(location.search);
      landingOpen = isLanding(currentParams);
      questsOpen = currentParams.get('page') === 'quests';
      if (questsOpen) {
        finderOpen = false;
        detailsOpen = false;
        return;
      }
      finderMode = currentParams.get('finder-mode') === 'chain' ? 'chain' : 'recipes';
      const currentFinder = finderFromUrl(currentParams);
      finderOpen = currentFinder !== null;
      if (currentFinder) {
        finderConstraints = currentFinder;
        detailsOpen = false;
        recipeQuery = '';
        void resolveConstraints(currentFinder, entryById).then((known) => {
          if (known !== currentFinder && location.search === `?${currentParams}`)
            finderConstraints = known;
        });
        return;
      }
      const id = currentParams.get('item');
      query = catalogSearchFromUrl(currentParams);
      recipeQuery = recipeFilterFromUrl(currentParams);
      const linkedView = recipeViewFromUrl(currentParams.get('view'));
      const currentSpecial = specialNavigationFromUrl(currentParams);
      if (id && entryById.has(id)) {
        select(id, false, linkedView);
        specialType = currentSpecial.specialType;
        specialScope = currentSpecial.specialScope;
      } else {
        detailsOpen = false;
        specialType = '';
        specialScope = 'item';
        recipeQuery = '';
        if (id && repository) void reopenRenamedItem(id);
      }
    };
    /** A visit before a dataset change can name the item by its other ID. */
    const reopenRenamedItem = async (id: string) => {
      const known = await resolveItemId(id, entryById);
      const url = new URL(location.href);
      if (known === id || url.searchParams.get('item') !== id) return;
      url.searchParams.set('item', known);
      history.replaceState({ id: known }, '', url);
      handlePopState();
    };
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        const modalInput = document.querySelector<HTMLInputElement>('dialog[open] input');
        if (modalInput) {
          modalInput.focus();
          return;
        }
        if (finderOpen || landingOpen || questsOpen) {
          showItemList();
          void tick().then(() => searchInput?.focus());
          return;
        }
        detailsOpen = false;
        searchInput?.focus();
      }
    };
    addEventListener('popstate', handlePopState);
    addEventListener('keydown', handleShortcut);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') void datasetManager.refreshAvailability();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    const availabilityTimer = window.setInterval(
      () => void datasetManager.refreshAvailability(),
      15 * 60 * 1_000,
    );
    let disposed = false;
    void initializeShellUpdate(() => (shellUpdating = true))
      .then(async () => {
        if (disposed || shellUpdating) return;
        const startupSequence = datasetLoadSequence + 1;
        // Do not delay cached browsing while the current network policy arrives.
        const rollout = DatasetRepository.startupRollout(params.get('version') ?? undefined).catch(
          () => undefined,
        );
        if (!(await loadDataset())) return;
        const initialRepository = repository;
        const decision = await rollout;
        if (disposed || !decision || !repository || datasetStatus !== 'ready') return;
        if (datasetLoadSequence !== startupSequence || repository !== initialRepository) {
          // A successful manual switch while the request was pending wins this epoch.
          await repository.acknowledgeRollout(decision.rolloutEpoch);
          return;
        }
        if (decision.datasetId === repository.datasetId) {
          await repository.acknowledgeRollout(decision.rolloutEpoch);
          return;
        }
        // Startup loading preserves the item and falls back to the usable active
        // cache without acknowledging the epoch if the new bootstrap is unavailable.
        await loadDataset(undefined, true, decision.gtnhVersion);
      })
      .catch((error: unknown) => console.warn('Background dataset rollout unavailable', error));
    return () => {
      disposed = true;
      removeEventListener('popstate', handlePopState);
      removeEventListener('keydown', handleShortcut);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.clearInterval(availabilityTimer);
    };
  });
</script>

<svelte:window
  onkeydown={updateKeyboardModifiers}
  onkeyup={updateKeyboardModifiers}
  onpointermove={updateKeyboardModifiers}
  onpointerdown={updateKeyboardModifiers}
  onblur={releaseKeyboardModifiers}
/>
<svelte:head
  ><title
    >{questsOpen
      ? 'Questbook Browser - GTNH Recipe Browser'
      : finderOpen
        ? 'Recipe finder - GTNH Recipe Browser'
        : itemOverviewSelected && detailsOpen
          ? `${itemOverviewSelected.name} - GTNH Recipe Browser`
          : 'GTNH Recipe Browser'}</title
  ></svelte:head
>

<div class="app-shell">
  <QuestPreviewLayer />
  {#snippet navigation()}
    {#if !landingOpen}
      <PrimaryNavigation
        itemsHref={catalogUrl(navigationBase).href}
        finderHref={finderUrl(navigationBase, finderConstraints, finderMode).href}
        questsHref={questbook.url(navigationBase).href}
        {finderOpen}
        {questsOpen}
        {finderDiscovered}
        {questsDiscovered}
        openItems={() => showItemList()}
        openFinder={() => {
          acknowledgeFinder();
          if (!finderOpen) showFinder();
        }}
        openQuests={() => {
          if (!questsOpen) showQuests();
        }}
      />
    {/if}
  {/snippet}
  <Feedback>
    {#snippet children(openFeedback)}
      <AppHeader
        {openFeedback}
        {navigation}
        {datasetVersion}
        activeDataset={datasetManager.activeDataset}
        datasetUpdateAvailable={datasetManager.hasRevisionUpdate(repository?.datasetId)}
        newVersion={datasetManager.newVersion}
        {shellUpdating}
        showHome={showLanding}
        landing={landingOpen}
        showProjectLinks={!landingOpen}
        openDatasetManager={() => datasetManager.show()}
      />
      {#if landingOpen}
        <LandingPage
          exactEntries={entryById}
          families={repository?.browseEntries ?? []}
          loading={datasetStatus === 'loading'}
          progress={datasetProgress}
          itemsUrl={catalogUrl(navigationBase).href}
          finderHref={finderUrl(navigationBase, { inputs: [], outputs: [] }).href}
          questHref={questbook.url(navigationBase).href}
          {finderDiscovered}
          {questsDiscovered}
          openQuests={showQuests}
          openItems={() => showItemList(true)}
          openFinder={() => showFinder({ inputs: [], outputs: [] })}
          navigate={(id, view) => select(id, true, view)}
        />
      {:else if questsOpen}
        {#await loadQuests()}
          <main class="feature-loading" aria-busy="true">
            <LoadingProgress title="Loading quests…" />
          </main>
        {:then view}
          <view.default
            recipeVersion={datasetVersion}
            navigate={(id, view) => {
              if (datasetStatus === 'ready' && !entryById.has(id)) return false;
              select(id, true, view);
              return true;
            }}
          />
        {:catch}
          <main class="feature-loading">
            <EmptyState
              error
              title="Questbook didn’t load"
              text="Check your connection and try again."
              retry={() => location.reload()}
            />
          </main>
        {/await}
      {:else if datasetStatus !== 'ready'}
        <ApplicationState
          status={datasetStatus}
          stage={datasetStage}
          progress={datasetProgress}
          loadingVersion={datasetVersion === '…' ? undefined : datasetVersion}
          error={datasetError}
          retry={() => loadDataset(loadTargetDatasetId, loadPreserveSelection, loadTargetVersion)}
        />
      {:else if finderOpen && repository}
        {#await loadFinder()}
          <main class="feature-loading" aria-busy="true">
            <LoadingProgress title="Loading Recipe Finder…" />
          </main>
        {:then view}
          <view.default
            {repository}
            mode={finderMode}
            setMode={(next) => {
              finderMode = next;
              showFinder();
            }}
            constraints={finderConstraints}
            change={showFinder}
            navigate={(id, view) => select(id, true, view)}
          />
        {:catch}
          <main class="feature-loading">
            <EmptyState
              error
              title="Recipe Finder didn’t load"
              text="Check your connection and try again."
              retry={() => location.reload()}
            />
          </main>
        {/await}
      {:else if selected && repository}
        <main
          class:home-view={!detailsOpen}
          class:resizing={sidebarResizing}
          style:--sidebar-width={`${sidebarWidth}px`}
        >
          <CatalogPane
            {selected}
            {detailsOpen}
            bind:query
            bind:searchInput
            catalog={repository.browseEntries}
            entryById={repository.browseEntriesById}
            exactEntryById={entryById}
            loadSearchDocuments={(ore) => repository!.loadSearchDocuments(ore)}
            bind:sidebarWidth
            bind:sidebarResizing
            select={(id) => select(id)}
            navigate={(id, view) => select(id, true, view)}
          />

          <section class:mobile-visible={detailsOpen} class="detail">
            <button class="mc-button back" onclick={() => showItemList()}>
              <BackIcon />
              Back to items
            </button>
            <ItemOverview
              {repository}
              selected={itemOverviewSelected!}
              loading={itemDataLoading}
              error={itemDataError}
              retry={() => selection.retry()}
              {entryById}
              navigate={(id, view) => select(id, true, view)}
            />
            <RecipeBrowser
              {repository}
              retryItem={() => selection.retry()}
              {selected}
              {mode}
              {recipeQuery}
              {specialType}
              {specialScope}
              active={detailsOpen}
              {itemDataLoading}
              {itemDataError}
              {setRecipeQuery}
              {setMode}
              {setSpecialNavigation}
              navigate={(id, view) => select(id, true, view)}
              openQuest={(id, version, chapter) => showQuests({ id, version, chapter })}
            />
          </section>
        </main>
      {/if}
      {#if !landingOpen}<AppFooter />{/if}
    {/snippet}
  </Feedback>
</div>

{#if datasetManager.open}
  <DatasetManager
    datasets={datasetManager.datasets}
    currentDatasetId={repository?.datasetId}
    recipeVersion={datasetVersion}
    loading={datasetManager.loading}
    error={datasetManager.error}
    installingDatasetId={datasetManager.installingDatasetId}
    switchingDatasetId={datasetManager.switchingDatasetId}
    installProgress={datasetManager.installProgress}
    storageUsage={datasetManager.storageUsage}
    storageReport={datasetManager.storageReport}
    close={() => (datasetManager.open = false)}
    install={(version) => datasetManager.install(version)}
    cancelInstall={() => datasetManager.cancelInstall()}
    switchDataset={(version) => datasetManager.switchDataset(version)}
    deleteDataset={(state) => datasetManager.deleteDataset(state)}
  />
{/if}

<ItemTouchOverlay />
