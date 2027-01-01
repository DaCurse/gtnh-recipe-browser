<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { trackEvent } from './lib/analytics';
  import type { CatalogFilter } from './lib/catalog/catalogFilter';
  import CatalogPane from './lib/catalog/CatalogPane.svelte';
  import type { DatasetRepository } from './lib/dataset/dataset';
  import DatasetManager from './lib/dataset/DatasetManager.svelte';
  import RenewalNotice from './lib/dataset/RenewalNotice.svelte';
  import { DatasetManagerState } from './lib/dataset/datasetManagerState.svelte';
  import { DatasetSession } from './lib/dataset/datasetSession.svelte';
  import Feedback from './lib/feedback/Feedback.svelte';
  import type { RecipeConstraints } from './lib/finder/recipeFinder';
  import { provideCatalogEntrySource, useCatalogEntry } from './lib/items/catalogEntryLoad.svelte';
  import { provideMobSource } from './lib/mobs/mobSource';
  import ItemOverview from './lib/items/ItemOverview.svelte';
  import { resolveConstraints, resolveItemId } from './lib/items/itemSpellings';
  import { clearItemTouch, itemTouchState } from './lib/items/itemTouch.svelte';
  import ItemTouchOverlay from './lib/items/ItemTouchOverlay.svelte';
  import MissingItem from './lib/items/MissingItem.svelte';
  import LandingPage from './lib/landing/LandingPage.svelte';
  import MultiblockGuide from './lib/multiblocks/MultiblockGuide.svelte';
  import { useMultiblockGuide } from './lib/multiblocks/guide.svelte';
  import { isMultiblockView } from './lib/multiblocks/repository';
  import { useMultiblocks } from './lib/multiblocks/state.svelte';
  import QuestPreviewLayer from './lib/questbook/QuestPreviewLayer.svelte';
  import { questbook } from './lib/questbook/state.svelte';
  import RecipeBrowser from './lib/recipes/RecipeBrowser.svelte';
  import AppFooter from './lib/shell/AppFooter.svelte';
  import AppHeader from './lib/shell/AppHeader.svelte';
  import WhatsNew from './lib/shell/WhatsNew.svelte';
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
  import ItemsFailed from './lib/shell/ItemsFailed.svelte';
  import { initializeShellUpdate } from './lib/shell/shellUpdate';
  import { specialContextEntry } from './lib/special/specialContext';
  import { appAddress, isTopicOf, shownAddress, topicPage } from './lib/topics/topicPage';
  import { pageOrigins } from './lib/topics/pageOrigin';
  import TopicTab from './lib/topics/TopicTab.svelte';
  import type { CatalogEntry, DatasetVersion, RecipeView, SpecialScope } from './lib/types';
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

  const initial = routeFromUrl(appAddress());
  let screen = $state<Screen>(initial.screen);
  let finderMode = $state(initial.finderMode);
  let finderConstraints = $state<RecipeConstraints>(initial.constraints);
  let query = $state(initial.search);
  let recipeQuery = $state(initial.recipeFilter);
  let selectedId = $state(initial.item);
  /** An unknown item whose other ID is being looked up. */
  let resolvingId = $state('');
  let mode = $state<RecipeView>(initial.view);
  let specialType = $state(initial.specialType);
  let specialScope = $state<SpecialScope>(initial.specialScope);
  let shellUpdating = $state(false);
  let sidebarWidth = $state(410);
  let sidebarResizing = $state(false);
  let searchInput = $state<HTMLInputElement>();
  let catalogFilter = $state<CatalogFilter>('all');

  provideCatalogEntrySource(() =>
    screen === 'quests' && questbook.repository ? questbook.repository : repository,
  );
  provideMobSource(() => repository);
  const detailsOpen = $derived(screen === 'item');
  const selection = useCatalogEntry(() => (detailsOpen ? selectedId : undefined));
  const navigationBase = $derived.by(() => {
    const url = catalogSearchUrl(appAddress(), query);
    if (repository) url.searchParams.set('version', repository.datasetId);
    return url;
  });
  /** Whether the visitor is still on the page they came to, or came back to it. History marks it. */
  let onTopicPage = $state(topicPage !== undefined);
  if (topicPage) history.replaceState({ ...history.state, topicPage: true }, '');
  const onTopic = $derived(
    onTopicPage &&
      detailsOpen &&
      repository !== null &&
      isTopicOf(selectedId, repository.datasetId),
  );
  /** Topic pages open with their text. This stays as it is while the visitor is elsewhere. */
  let topicTextOpen = $state(topicPage !== undefined);
  const entryById = $derived(repository?.catalogEntriesById ?? new Map<string, CatalogEntry>());
  const selected = $derived(selection.entry ?? entryById.get(selectedId));
  const overviewEntry = $derived(
    selected && repository
      ? specialContextEntry(repository, selected, specialType, specialScope)
      : selected,
  );

  if (initial.screen === 'quests') discover('quests');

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
    if (url.search !== appAddress().search)
      history.replaceState(history.state, '', onTopicPage ? shownAddress(url) : url.href);
  }

  function pushUrl(url: URL, state: unknown = null) {
    onTopicPage = false;
    history.pushState(state, '', url.href);
  }

  $effect(() => replaceUrl(catalogSearchUrl(appAddress(), query)));
  $effect(() => replaceUrl(recipeFilterUrl(appAddress(), recipeQuery)));

  let analyticsPage = '';
  let analyticsItem = '';
  const nextOrigin = pageOrigins();
  $effect(() => {
    const page = screen === 'finder' && finderMode === 'chain' ? 'chain' : screen;
    const key = [page, detailsOpen ? selectedId : '', detailsOpen ? mode : ''].join('|');
    if (key !== analyticsPage) {
      analyticsPage = key;
      trackEvent('$pageview', {
        screen: page,
        ...(repository && { dataset_version: repository.gtnhVersion }),
        ...nextOrigin(),
      });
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
    const url = appAddress();
    const version = url.searchParams.get('version');
    url.search = '';
    if (version) url.searchParams.set('version', version);
    pushUrl(url);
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
    const url = questbook.url(appAddress());
    if (destination) url.searchParams.set('quest-version', destination.version);
    pushUrl(url, destination ? { questReturnTo: returnTo } : null);
  }

  /** The guide starts with a click in the app, never over a link that someone shared. */
  let finderGuided = $state(false);
  function guideFinder() {
    if (!discovered.finder) finderGuided = true;
    discover('finder');
  }
  function openFinder(next?: RecipeConstraints) {
    guideFinder();
    if (screen !== 'finder') showFinder(next);
  }

  function showFinder(next = finderConstraints) {
    screen = 'finder';
    recipeQuery = '';
    finderConstraints = next;
    pushUrl(finderUrl(appAddress(), next, finderMode));
  }

  function catalogUrl(base: string | URL): URL {
    const url = itemListUrl(base);
    url.searchParams.set('page', 'items');
    return url;
  }

  let newsOpen = $state(false);
  function openNews() {
    discover('news');
    newsOpen = true;
  }
  /** Something from the news, in the version that is open. */
  function newsUrl(address: string): URL {
    const url = new URL(navigationBase);
    url.search = address;
    const version = navigationBase.searchParams.get('version');
    if (version) url.searchParams.set('version', version);
    return url;
  }

  function showItemList(clearSearch = false) {
    const fromItems = screen === 'item' || screen === 'catalog';
    screen = 'catalog';
    if (clearSearch) query = '';
    recipeQuery = '';
    const url = catalogSearchUrl(catalogUrl(appAddress()), query);
    if (fromItems) replaceUrl(url);
    else pushUrl(url);
  }

  function select(id: string, view: RecipeView = 'recipes') {
    screen = 'item';
    selectedId = id;
    mode = view;
    showSpecial('', 'item');
    recipeQuery = '';
    const url = itemListUrl(appAddress());
    url.searchParams.set('item', id);
    url.searchParams.set('view', view);
    pushUrl(url);
  }

  /** Open a version and keep the item, or whatever else the page shows. */
  const openVersion = ({ datasetId, gtnhVersion }: DatasetVersion) =>
    void session.load(datasetId, true, gtnhVersion);

  /** During the guide, a multiblock opens on its structure. */
  function selectFromList(id: string) {
    select(id);
    const tab = multiblockGuide.example && multiblocks.controllers.get(id);
    if (tab) setSpecialNavigation(tab, 'item');
  }

  const multiblocks = useMultiblocks(
    () => repository,
    () => [selectedId, screen],
  );
  const multiblockGuide = useMultiblockGuide({
    controllers: () => multiblocks.controllers,
    canStart: () => screen === 'catalog' && !datasetManager.renewalNotice && !datasetManager.open,
    listed: () => catalogFilter === 'multiblocks',
    opened: () => screen === 'item' && isMultiblockView(specialType),
    list: (limited) => {
      if (limited) query = '';
      catalogFilter = limited ? 'multiblocks' : 'all';
    },
    open: selectFromList,
  });

  function setMode(next: RecipeView) {
    if (onTopic) {
      discover(`topic-${next}`);
      const isBehindText = topicTextOpen && next === mode;
      topicTextOpen = false;
      if (isBehindText) return;
    }
    mode = next;
    showSpecial('', 'item');
    recipeQuery = '';
    const url = specialNavigationUrl(recipeFilterUrl(appAddress(), ''), '');
    url.searchParams.set('view', mode);
    replaceUrl(url);
  }

  function showTopicText() {
    const { view, specialType, specialScope } = routeFromUrl(topicPage!.address);
    topicTextOpen = true;
    mode = view;
    showSpecial(specialType, specialScope);
    recipeQuery = '';
    replaceUrl(catalogSearchUrl(topicPage!.address, query));
  }

  function setSpecialNavigation(type: string, scope: SpecialScope) {
    showSpecial(type, scope);
    recipeQuery = '';
    replaceUrl(specialNavigationUrl(recipeFilterUrl(appAddress(), ''), specialType, specialScope));
  }

  /** Keep the item and the Finder's items of the address, or of the previous dataset. */
  async function prepareSelection(
    loaded: DatasetRepository,
    preserveSelection: boolean,
  ): Promise<() => void> {
    const goods = loaded.catalogEntriesById;
    const wantedId =
      (preserveSelection && selectedId) || routeFromUrl(appAddress()).item || undefined;
    const knownId = wantedId && (await resolveItemId(wantedId, goods));
    const previousConstraints = finderConstraints;
    const constraints = await resolveConstraints(previousConstraints, goods);
    return () => {
      // The visitor may have moved on while the names were looked up.
      if (finderConstraints === previousConstraints) finderConstraints = constraints;
      const nextId = !selectedId || selectedId === wantedId ? knownId : selectedId;
      // The page of an item that this version lacks says so and keeps the address.
      if (nextId && (goods.has(nextId) || screen === 'item')) {
        // The same item under another ID is not another page view.
        if (screen === 'item')
          analyticsPage = analyticsPage.replace(`|${selectedId}|`, `|${nextId}|`);
        selectedId = nextId;
      } else {
        selectedId = (
          loaded.entries.find((entry) => entry.searchable !== false) ?? loaded.entries[0]!
        ).id;
      }
      if (!detailsOpen) showSpecial('', 'item');
      if (!detailsOpen) recipeQuery = '';
      let url = appAddress();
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
      const url = appAddress();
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
    selectedId = route.item;
    mode = route.view;
    if (repository && !entryById.has(route.item)) void reopenRenamedItem(route.item);
  }

  /** A visit before a dataset change can name the item by its other ID. */
  async function reopenRenamedItem(id: string) {
    resolvingId = id;
    const known = await resolveItemId(id, entryById);
    if (resolvingId === id) resolvingId = '';
    const url = appAddress();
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
    const reconnectVisible = () => {
      if (document.visibilityState === 'visible') session.reconnect();
    };
    const reconnect = () => session.reconnect();
    document.addEventListener('visibilitychange', refreshVisible);
    document.addEventListener('visibilitychange', reconnectVisible);
    window.addEventListener('online', reconnect);
    // A hidden page looks again once the visitor is back.
    const availabilityTimer = window.setInterval(refreshVisible, 15 * 60 * 1_000);
    let disposed = false;
    void initializeShellUpdate(() => (shellUpdating = true))
      .then(async () => {
        if (!disposed && !shellUpdating) await session.start(() => disposed);
      })
      .catch((error: unknown) => console.warn('Background dataset rollout unavailable', error));
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', refreshVisible);
      document.removeEventListener('visibilitychange', reconnectVisible);
      window.removeEventListener('online', reconnect);
      window.clearInterval(availabilityTimer);
    };
  });
</script>

<svelte:window
  onpopstate={() => {
    onTopicPage = history.state?.topicPage === true || location.pathname === topicPage?.path;
    applyRoute(routeFromUrl(appAddress()));
  }}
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
        : onTopic || (!repository && onTopicPage && detailsOpen)
          ? topicPage!.title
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
        openFinder={() => openFinder()}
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
  {#snippet itemsFailed()}
    <ItemsFailed
      error={session.error}
      unpublished={session.unpublished}
      retry={() => session.retry()}
      {openVersion}
    />
  {/snippet}
  <Feedback>
    {#snippet children(openFeedback)}
      <AppHeader
        {openFeedback}
        {openNews}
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
          totals={session.totals}
          failed={session.status === 'error' ? itemsFailed : undefined}
          itemsUrl={catalogUrl(navigationBase).href}
          finderHref={finderUrl(navigationBase, { inputs: [], outputs: [] }, finderMode).href}
          questHref={questbook.url(navigationBase).href}
          openQuests={() => showQuests()}
          openItems={() => showItemList(true)}
          openFinder={() => openFinder({ inputs: [], outputs: [] })}
          {openNews}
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
            mobs={repository ?? undefined}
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
          failed={itemsFailed}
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
            guided={finderGuided}
            endGuide={() => (finderGuided = false)}
            navigate={select}
          />
        {:catch}
          {@render pageFailed('Recipe Finder didn’t load')}
        {/await}
      {:else if repository}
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
            controllers={multiblocks.controllers}
            reveal={catalogFilter === 'multiblocks' ? multiblockGuide.example : undefined}
            select={selectFromList}
            navigate={select}
          />

          <section
            class:mobile-visible={detailsOpen}
            class:topic-open={onTopic && topicTextOpen}
            class="detail"
          >
            <button class="mc-button back" onclick={() => showItemList()}>
              <BackIcon />
              Back to items
            </button>
            {#if selected}
              <ItemOverview
                {repository}
                selected={overviewEntry!}
                loading={selection.loading}
                error={selection.error}
                retry={() => selection.retry()}
                {entryById}
                navigate={select}
              />
              {#snippet topicText()}<TopicTab
                  {repository}
                  {entryById}
                  navigate={select}
                  {setMode}
                />{/snippet}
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
                details={onTopic
                  ? { open: topicTextOpen, show: showTopicText, text: topicText }
                  : undefined}
                {setSpecialNavigation}
                navigate={select}
                openQuest={(id, version, chapter) => showQuests({ id, version, chapter })}
                {multiblocks}
              />
            {:else if detailsOpen && resolvingId !== selectedId}
              <MissingItem id={selectedId} {repository} {openVersion} />
            {/if}
          </section>
        </main>
      {/if}
      {#if screen !== 'landing'}<AppFooter {openNews} />{/if}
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

{#if newsOpen}
  <WhatsNew
    href={(address) => newsUrl(address).href}
    open={(address) => {
      newsOpen = false;
      pushUrl(newsUrl(address));
      applyRoute(routeFromUrl(appAddress()));
      if (screen === 'finder') guideFinder();
    }}
    close={() => (newsOpen = false)}
  />
{/if}
<MultiblockGuide guide={multiblockGuide} />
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
