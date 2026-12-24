<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { trackEvent } from './lib/analytics';
  import type { CatalogFilter } from './lib/catalog/catalogFilter';
  import CatalogPane from './lib/catalog/CatalogPane.svelte';
  import type { DatasetRepository } from './lib/dataset/dataset';
  import DatasetManager from './lib/dataset/DatasetManager.svelte';
  import RenewalNotice from './lib/dataset/RenewalNotice.svelte';
  import { shouldExplainMove } from './lib/dataset/renewal';
  import { DatasetManagerState } from './lib/dataset/datasetManagerState.svelte';
  import { DatasetSession } from './lib/dataset/datasetSession.svelte';
  import Feedback from './lib/feedback/Feedback.svelte';
  import type { RecipeConstraints } from './lib/finder/recipeFinder';
  import { provideCatalogEntrySource, useCatalogEntry } from './lib/items/catalogEntryLoad.svelte';
  import ItemOverview from './lib/items/ItemOverview.svelte';
  import { resolveConstraints, resolveItemId } from './lib/items/itemSpellings';
  import { clearItemTouch, itemTouchState } from './lib/items/itemTouch.svelte';
  import ItemTouchOverlay from './lib/items/ItemTouchOverlay.svelte';
  import LandingPage from './lib/landing/LandingPage.svelte';
  import MultiblockGuide from './lib/multiblocks/MultiblockGuide.svelte';
  import { isMultiblockView, loadControllers } from './lib/multiblocks/repository';
  import QuestPreviewLayer from './lib/questbook/QuestPreviewLayer.svelte';
  import { questbook } from './lib/questbook/state.svelte';
  import RecipeBrowser from './lib/recipes/RecipeBrowser.svelte';
  import AppFooter from './lib/shell/AppFooter.svelte';
  import AppHeader from './lib/shell/AppHeader.svelte';
  import ApplicationState from './lib/shell/ApplicationState.svelte';
  import { discover, discovered } from './lib/shell/featureDiscovery.svelte';
  import {
    catalogSearchUrl,
    finderUrl,
    itemListUrl,
    recipeFilterUrl,
    routeFromUrl,
    specialNavigationUrl,
    type Route,
    type Screen,
  } from './lib/shell/navigation';
  import PrimaryNavigation from './lib/shell/PrimaryNavigation.svelte';
  import { initializeShellUpdate } from './lib/shell/shellUpdate';
  import { specialContextEntry } from './lib/special/specialContext';
  import type { CatalogEntry, RecipeView, SpecialScope } from './lib/types';
  import BackIcon from './lib/ui/BackIcon.svelte';
  import EmptyState from './lib/ui/EmptyState.svelte';
  import {
    releaseKeyboardModifiers,
    updateKeyboardModifiers,
  } from './lib/ui/keyboardModifiers.svelte';
  import LoadingProgress from './lib/ui/LoadingProgress.svelte';

  let finderModule: Promise<typeof import('./lib/finder/RecipeFinder.svelte')> | undefined;
  const loadFinder = () => (finderModule ??= import('./lib/finder/RecipeFinder.svelte'));
  let questModule: Promise<typeof import('./lib/questbook/QuestBrowser.svelte')> | undefined;
  const loadQuests = () => (questModule ??= import('./lib/questbook/QuestBrowser.svelte'));

  const session: DatasetSession = new DatasetSession({
    prepare: prepareSelection,
    loaded: () => datasetManager.refreshAvailability(),
  });
  const datasetManager: DatasetManagerState = new DatasetManagerState({
    getRepository: () => session.repository,
    loadDataset: (version, preserveSelection) =>
      session.load(version.datasetId, preserveSelection, version.gtnhVersion),
  });
  const repository = $derived(session.repository);
  const datasetVersion = $derived(session.version ?? '…');

  const initial = routeFromUrl(location.href);
  let screen = $state<Screen>(initial.screen);
  let finderMode = $state(initial.finderMode);
  let finderConstraints = $state<RecipeConstraints>(initial.constraints);
  let query = $state(initial.search);
  let recipeQuery = $state(initial.recipeFilter);
  let selectedId = $state(initial.item);
  let mode = $state<RecipeView>(initial.view);
  let specialType = $state(initial.specialType);
  let specialScope = $state<SpecialScope>(initial.specialScope);
  let shellUpdating = $state(false);
  let sidebarWidth = $state(410);
  let sidebarResizing = $state(false);
  let searchInput = $state<HTMLInputElement>();
  let catalogFilter = $state<CatalogFilter>('all');
  /** The items that open a multiblock of their own, and the tab it has. */
  let controllers = $state.raw<ReadonlyMap<string, string>>(new Map());
  let guided = $state(false);

  provideCatalogEntrySource(() =>
    screen === 'quests' && questbook.repository ? questbook.repository : repository,
  );
  const detailsOpen = $derived(screen === 'item');
  const selection = useCatalogEntry(() => (detailsOpen ? selectedId : undefined));
  const navigationBase = $derived.by(() => {
    const url = catalogSearchUrl(location.href, query);
    if (repository) url.searchParams.set('version', repository.datasetId);
    return url;
  });
  const entryById = $derived(repository?.catalogEntriesById ?? new Map<string, CatalogEntry>());
  const selected = $derived(selection.entry ?? entryById.get(selectedId));
  const overviewEntry = $derived(
    selected && repository
      ? specialContextEntry(repository, selected, specialType, specialScope)
      : selected,
  );

  if (initial.screen === 'quests') discover('quests');
  if (initial.screen === 'finder') discover('finder');

  // What the finger or the pointer opened belongs to the page it was opened on.
  $effect(() => {
    void repository;
    void selectedId;
    void screen;
    void query;
    untrack(() => {
      clearItemTouch();
      itemTouchState.menu = undefined;
    });
  });

  /** Correct the address in place. History state holds where a quest returns to. */
  function replaceUrl(url: URL) {
    if (url.search !== location.search) history.replaceState(history.state, '', url);
  }

  $effect(() => replaceUrl(catalogSearchUrl(location.href, query)));
  $effect(() => replaceUrl(recipeFilterUrl(location.href, recipeQuery)));

  let analyticsPage = '';
  let analyticsItem = '';
  $effect(() => {
    const page = screen === 'finder' && finderMode === 'chain' ? 'chain' : screen;
    const key = [page, detailsOpen ? selectedId : '', detailsOpen ? mode : ''].join('|');
    if (key !== analyticsPage) {
      analyticsPage = key;
      trackEvent(
        '$pageview',
        repository ? { screen: page, dataset_version: repository.gtnhVersion } : { screen: page },
      );
    }
    if (detailsOpen && selected && repository) {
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

  function showSpecial(type: string, scope: SpecialScope) {
    specialType = type;
    specialScope = type ? scope : 'item';
  }

  function showLanding() {
    screen = 'landing';
    query = '';
    recipeQuery = '';
    const url = new URL(location.href);
    const version = url.searchParams.get('version');
    url.search = '';
    if (version) url.searchParams.set('version', version);
    history.pushState(null, '', url);
  }

  function showQuests(destination?: { id: string; version: string; chapter?: string }) {
    const returnTo = location.href;
    discover('quests');
    screen = 'quests';
    query = '';
    recipeQuery = '';
    if (destination) {
      questbook.questId = destination.id;
      questbook.chapterId = destination.chapter ?? '';
    }
    const url = questbook.url(location.href);
    if (destination) url.searchParams.set('quest-version', destination.version);
    history.pushState(destination ? { questReturnTo: returnTo } : null, '', url);
  }

  function showFinder(next = finderConstraints) {
    discover('finder');
    screen = 'finder';
    recipeQuery = '';
    finderConstraints = next;
    history.pushState(null, '', finderUrl(location.href, next, finderMode));
  }

  function catalogUrl(base: string | URL): URL {
    const url = itemListUrl(base);
    url.searchParams.set('page', 'items');
    return url;
  }

  function showItemList(clearSearch = false) {
    const fromItems = screen === 'item' || screen === 'catalog';
    screen = 'catalog';
    if (clearSearch) query = '';
    recipeQuery = '';
    const url = catalogSearchUrl(catalogUrl(location.href), query);
    if (fromItems) replaceUrl(url);
    else history.pushState(null, '', url);
  }

  function select(id: string, view: RecipeView = 'recipes') {
    screen = 'item';
    selectedId = id;
    mode = view;
    showSpecial('', 'item');
    recipeQuery = '';
    const url = itemListUrl(location.href);
    url.searchParams.set('item', id);
    url.searchParams.set('view', view);
    history.pushState(null, '', url);
  }

  /** During the guide, a multiblock opens on its structure. */
  function selectFromList(id: string) {
    select(id);
    const tab = guided && controllers.get(id);
    if (tab) setSpecialNavigation(tab, 'item');
  }

  let controllersFailed = false;
  let controllersAttempt = $state(0);
  $effect(() => {
    // Another item or page is a chance to try again.
    void [selectedId, screen];
    if (controllersFailed) controllersAttempt++;
  });
  $effect(() => {
    void controllersAttempt;
    const loaded = repository;
    controllers = new Map();
    controllersFailed = false;
    if (!loaded) return;
    loadControllers((key) => loaded.optionalPart(key)).then(
      (found) => {
        if (loaded === repository) controllers = found;
      },
      () => {
        // The list works without the filter.
        if (loaded === repository) controllersFailed = true;
      },
    );
  });

  /** The Electric Blast Furnace is one of the first that everyone builds. */
  const FIRST_MULTIBLOCK = 'i:gregtech:gt.blockmachines:1000';
  const exampleMultiblock = $derived(
    controllers.has(FIRST_MULTIBLOCK) ? FIRST_MULTIBLOCK : controllers.keys().next().value,
  );
  // One message at a time: what became of old data comes first.
  $effect(() => {
    if (screen !== 'catalog' || !controllers.size || discovered.multiblocks || guided) return;
    if (datasetManager.renewalNotice || datasetManager.open) return;
    let cancelled = false;
    void shouldExplainMove().then((other) => {
      if (!cancelled && !other) guided = true;
    });
    return () => {
      cancelled = true;
    };
  });
  function finishGuide() {
    discover('multiblocks');
    guided = false;
    catalogFilter = 'all';
  }

  function setMode(next: RecipeView) {
    mode = next;
    showSpecial('', 'item');
    recipeQuery = '';
    const url = specialNavigationUrl(recipeFilterUrl(location.href, ''), '');
    url.searchParams.set('view', mode);
    replaceUrl(url);
  }

  function setSpecialNavigation(type: string, scope: SpecialScope) {
    showSpecial(type, scope);
    recipeQuery = '';
    replaceUrl(specialNavigationUrl(recipeFilterUrl(location.href, ''), specialType, specialScope));
  }

  /** Keep the item and the Finder's items of the address, or of the previous dataset. */
  async function prepareSelection(
    loaded: DatasetRepository,
    preserveSelection: boolean,
  ): Promise<() => void> {
    const goods = loaded.catalogEntriesById;
    const wantedId =
      (preserveSelection && selectedId) || routeFromUrl(location.href).item || undefined;
    const knownId = wantedId && (await resolveItemId(wantedId, goods));
    const previousConstraints = finderConstraints;
    const constraints = await resolveConstraints(previousConstraints, goods);
    return () => {
      // The visitor may have moved on while the names were looked up.
      if (finderConstraints === previousConstraints) finderConstraints = constraints;
      const nextId = !selectedId || selectedId === wantedId ? knownId : selectedId;
      if (nextId && goods.has(nextId)) {
        // The same item under another ID is not another page view.
        if (screen === 'item')
          analyticsPage = analyticsPage.replace(`|${selectedId}|`, `|${nextId}|`);
        selectedId = nextId;
      } else {
        if (screen === 'item') screen = 'catalog';
        selectedId = (
          loaded.entries.find((entry) => entry.searchable !== false) ?? loaded.entries[0]!
        ).id;
      }
      if (!detailsOpen) showSpecial('', 'item');
      if (!detailsOpen) recipeQuery = '';
      let url = new URL(location.href);
      url.searchParams.set('version', loaded.datasetId);
      if (detailsOpen) {
        url.searchParams.set('item', selectedId);
        url.searchParams.set('view', mode);
      } else for (const key of ['item', 'view', 'recipe-filter']) url.searchParams.delete(key);
      url = specialNavigationUrl(url, specialType, specialScope);
      replaceUrl(url);
    };
  }

  /** Follow the browser's Back and Forward buttons. */
  function applyRoute(route: Route) {
    if (repository) {
      // An address from before a version switch still names the old dataset.
      const url = new URL(location.href);
      url.searchParams.set('version', repository.datasetId);
      replaceUrl(url);
    }
    screen = route.screen;
    if (route.screen === 'quests') return;
    finderMode = route.finderMode;
    recipeQuery = route.recipeFilter;
    if (route.screen === 'finder') {
      finderConstraints = route.constraints;
      const shown = finderConstraints;
      if (repository)
        void resolveConstraints(route.constraints, entryById).then((known) => {
          if (known !== route.constraints && finderConstraints === shown) finderConstraints = known;
        });
      return;
    }
    query = route.search;
    showSpecial(route.specialType, route.specialScope);
    if (route.screen !== 'item') return;
    if (repository && !entryById.has(route.item)) {
      screen = 'catalog';
      recipeQuery = '';
      showSpecial('', 'item');
      void reopenRenamedItem(route.item);
      return;
    }
    selectedId = route.item;
    mode = route.view;
  }

  /** A visit before a dataset change can name the item by its other ID. */
  async function reopenRenamedItem(id: string) {
    const known = await resolveItemId(id, entryById);
    const url = new URL(location.href);
    if (known === id || url.searchParams.get('item') !== id) return;
    url.searchParams.set('item', known);
    replaceUrl(url);
    applyRoute(routeFromUrl(url));
  }

  function focusSearch(event: KeyboardEvent) {
    if (!event.ctrlKey || event.key.toLowerCase() !== 'k') return;
    event.preventDefault();
    const modalInput = document.querySelector<HTMLInputElement>('dialog[open] input');
    if (modalInput) {
      modalInput.focus();
      return;
    }
    showItemList();
    void tick().then(() => searchInput?.focus());
  }

  onMount(() => {
    const refreshVisible = () => {
      if (document.visibilityState === 'visible') void datasetManager.refreshAvailability();
    };
    document.addEventListener('visibilitychange', refreshVisible);
    const availabilityTimer = window.setInterval(
      () => void datasetManager.refreshAvailability(),
      15 * 60 * 1_000,
    );
    let disposed = false;
    void initializeShellUpdate(() => (shellUpdating = true))
      .then(async () => {
        if (!disposed && !shellUpdating) await session.start(() => disposed);
      })
      .catch((error: unknown) => console.warn('Background dataset rollout unavailable', error));
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', refreshVisible);
      window.clearInterval(availabilityTimer);
    };
  });
</script>

<svelte:window
  onpopstate={() => applyRoute(routeFromUrl(location.href))}
  onkeydown={(event) => {
    updateKeyboardModifiers(event);
    focusSearch(event);
  }}
  onkeyup={updateKeyboardModifiers}
  onpointermove={updateKeyboardModifiers}
  onpointerdown={updateKeyboardModifiers}
  onblur={releaseKeyboardModifiers}
/>
<svelte:head
  ><title
    >{screen === 'quests'
      ? 'Questbook Browser - GTNH Recipe Browser'
      : screen === 'finder'
        ? 'Recipe finder - GTNH Recipe Browser'
        : detailsOpen && overviewEntry
          ? `${overviewEntry.name} - GTNH Recipe Browser`
          : 'GTNH Recipe Browser'}</title
  ></svelte:head
>

<div class="app-shell">
  <QuestPreviewLayer />
  {#snippet navigation()}
    {#if screen !== 'landing'}
      <PrimaryNavigation
        itemsHref={catalogUrl(navigationBase).href}
        finderHref={finderUrl(navigationBase, finderConstraints, finderMode).href}
        questsHref={questbook.url(navigationBase).href}
        {screen}
        openItems={() => showItemList()}
        openFinder={() => {
          if (screen !== 'finder') showFinder();
        }}
        openQuests={() => {
          if (screen !== 'quests') showQuests();
        }}
      />
    {/if}
  {/snippet}
  {#snippet pageLoading(title: string)}
    <main class="feature-loading" aria-busy="true"><LoadingProgress {title} /></main>
  {/snippet}
  {#snippet pageFailed(title: string)}
    <main class="feature-loading">
      <EmptyState
        error
        {title}
        text="Check your connection and try again."
        retry={() => location.reload()}
      />
    </main>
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
        landing={screen === 'landing'}
        openDatasetManager={() => datasetManager.show()}
      />
      {#if screen === 'landing'}
        <LandingPage
          exactEntries={entryById}
          families={repository?.browseEntries ?? []}
          loading={session.status === 'loading'}
          progress={session.progress}
          error={session.status === 'error' ? session.error : undefined}
          retry={() => session.retry()}
          itemsUrl={catalogUrl(navigationBase).href}
          finderHref={finderUrl(navigationBase, { inputs: [], outputs: [] }, finderMode).href}
          questHref={questbook.url(navigationBase).href}
          openQuests={() => showQuests()}
          openItems={() => showItemList(true)}
          openFinder={() => showFinder({ inputs: [], outputs: [] })}
          navigate={select}
        />
      {:else if screen === 'quests'}
        {#await loadQuests()}
          {@render pageLoading('Loading quests…')}
        {:then view}
          <view.default
            recipeVersion={datasetVersion}
            navigate={(id, view) => {
              if (session.status === 'ready' && !entryById.has(id)) return false;
              select(id, view);
              return true;
            }}
          />
        {:catch}
          {@render pageFailed('Questbook didn’t load')}
        {/await}
      {:else if session.status !== 'ready'}
        <ApplicationState
          status={session.status}
          stage={session.stage}
          progress={session.progress}
          loadingVersion={session.version}
          error={session.error}
          retry={() => session.retry()}
        />
      {:else if screen === 'finder' && repository}
        {#await loadFinder()}
          {@render pageLoading('Loading Recipe Finder…')}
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
            navigate={select}
          />
        {:catch}
          {@render pageFailed('Recipe Finder didn’t load')}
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
            bind:filter={catalogFilter}
            {controllers}
            reveal={guided && catalogFilter === 'multiblocks' ? exampleMultiblock : undefined}
            select={selectFromList}
            navigate={select}
          />

          <section class:mobile-visible={detailsOpen} class="detail">
            <button class="mc-button back" onclick={() => showItemList()}>
              <BackIcon />
              Back to items
            </button>
            <ItemOverview
              {repository}
              selected={overviewEntry!}
              loading={selection.loading}
              error={selection.error}
              retry={() => selection.retry()}
              {entryById}
              navigate={select}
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
              itemDataLoading={selection.loading}
              itemDataError={selection.error}
              setRecipeQuery={(next) => (recipeQuery = next)}
              {setMode}
              {setSpecialNavigation}
              navigate={select}
              openQuest={(id, version, chapter) => showQuests({ id, version, chapter })}
            />
          </section>
        </main>
      {/if}
      {#if screen !== 'landing'}<AppFooter />{/if}
    {/snippet}
  </Feedback>
</div>

{#if datasetManager.renewalNotice}
  <RenewalNotice
    notice={datasetManager.renewalNotice}
    close={() => void datasetManager.closeRenewalNotice()}
  />
{/if}
{#if datasetManager.open}
  <DatasetManager
    manager={datasetManager}
    currentDatasetId={repository?.datasetId}
    recipeVersion={datasetVersion}
  />
{/if}

{#if guided && exampleMultiblock && (screen === 'catalog' || screen === 'item')}
  <MultiblockGuide
    listed={catalogFilter === 'multiblocks'}
    opened={screen === 'item' && isMultiblockView(specialType)}
    showMultiblocks={() => {
      query = '';
      catalogFilter = 'multiblocks';
    }}
    open={() => selectFromList(exampleMultiblock)}
    finish={finishGuide}
  />
{/if}
<ItemTouchOverlay />

<style>
  .back {
    margin-block-end: 12px;
  }
  .feature-loading {
    display: grid;
    place-items: center;
    grid-template-columns: 1fr;
    flex: 1;
    min-height: 0;
  }
</style>
