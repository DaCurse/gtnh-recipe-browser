<script lang="ts">
  import { ItemTouch, clearItemTouch, mouseHint, openItemActions } from '../items/itemTouch.svelte';
  import { keyboardModifiers } from '../ui/keyboardModifiers.svelte';
  import type { RecipeView } from '../types';
  import { onMount, untrack } from 'svelte';
  import { createSearchReporter, trackEvent } from '../analytics';
  import CatalogVariantIcon from './CatalogVariantIcon.svelte';
  import FloatingCatalogTooltip from '../tooltips/FloatingCatalogTooltip.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import LoadingProgress from '../ui/LoadingProgress.svelte';
  import MinecraftText from '../ui/MinecraftText.svelte';
  import ProgressBar from '../ui/ProgressBar.svelte';
  import SearchField from '../ui/SearchField.svelte';
  import Select from '../ui/Select.svelte';
  import { minecraftHtmlPlainText } from '../ui/minecraftText';
  import VariantPicker from './VariantPicker.svelte';
  import { resolveCatalogVariant } from './catalogVariants';
  import {
    buildCatalogSearchDocuments,
    catalogDocumentMatches,
    parseCatalogSearchQuery,
    type CatalogSearchDocument,
  } from '../search/catalogSearch';
  import { catalogFilterOptions, filterCatalog, type CatalogFilter } from './catalogFilter';
  import { catalogSortOptions, isCatalogSort, sortCatalog, type CatalogSort } from './catalogSort';
  import { plainNameQuery, sortSearchMatches } from '../search/searchRanking';
  import {
    buildTypoIndex,
    typoTolerantMatches,
    type TypoCorrection,
    type TypoIndex,
  } from '../search/typoTolerance';
  import { addColorScores, blockColorScores } from '../search/blockColorScores';
  import SearchGuide from '../search/SearchGuide.svelte';
  import { oreCycle } from '../items/oreCycle';
  import type { CatalogBrowseEntry, CatalogEntry } from '../types';

  let {
    selected,
    detailsOpen,
    query = $bindable(),
    searchInput = $bindable(),
    catalog,
    entryById,
    exactEntryById,
    loadSearchDocuments,
    sidebarWidth = $bindable(),
    sidebarResizing = $bindable(),
    select,
    navigate,
    searchContext = 'catalog',
    filter = $bindable('all'),
    controllers,
    without,
    reveal,
  }: {
    selected?: CatalogEntry;
    detailsOpen: boolean;
    query: string;
    searchInput?: HTMLInputElement;
    catalog: CatalogBrowseEntry[];
    entryById: ReadonlyMap<string, CatalogBrowseEntry>;
    exactEntryById: ReadonlyMap<string, CatalogEntry>;
    loadSearchDocuments?: (includeOreDictionary: boolean) => Promise<CatalogSearchDocument[]>;
    sidebarWidth: number;
    sidebarResizing: boolean;
    select: (id: string) => void;
    navigate?: (id: string, view: RecipeView) => void;
    searchContext?: 'catalog' | 'finder_input' | 'finder_output';
    filter?: CatalogFilter;
    /** The items that open a multiblock of their own. */
    controllers?: ReadonlyMap<string, unknown>;
    /** Leaves out some items. */
    without?: (id: string) => boolean;
    /** An item that comes first, whatever the order. */
    reveal?: string;
  } = $props();

  let layout = $state<'list' | 'grid'>(
    typeof window !== 'undefined' && window.matchMedia('(max-width: 800px)').matches
      ? 'list'
      : 'grid',
  );
  function setLayout(next: 'list' | 'grid') {
    if (layout === next) return;
    layout = next;
    hideTooltip();
    clearItemTouch();
    try {
      localStorage.setItem('gtnh-catalog-layout', next);
    } catch {
      // Keep the selection for this visit when storage is unavailable.
    }
    trackEvent('catalog_layout_changed', { layout: next, search_context: searchContext });
  }

  let sort = $state<CatalogSort>('mixed');
  let shuffleSeed = $state(0);
  function changeSort(next: CatalogSort, reshuffle = false) {
    if (sort === next && !reshuffle) return;
    sort = next;
    if (reshuffle) shuffleSeed = crypto.getRandomValues(new Uint32Array(1))[0]!;
    hideTooltip();
    clearItemTouch();
    try {
      localStorage.setItem('gtnh-catalog-sort', next);
    } catch {
      /* Keep in-memory preference. */
    }
    trackEvent('catalog_sort_changed', { sort: next, reshuffle, search_context: searchContext });
  }

  let searchIds = $state<string[]>([]);
  let searchTotal = $state(0);
  /** Typo corrections behind the current results; empty for ordinary matches. */
  let searchCorrections = $state<TypoCorrection[]>([]);
  const correctedWords = $derived(new Set(searchCorrections.map((correction) => correction.from)));
  let fallbackTypoIndex: { ranks: ReadonlyMap<string, number>; index: TypoIndex } | undefined;
  let searchPending = $state(false);
  let searchLoadingMore = $state(false);
  let searchReady = $state(false);
  let searchInitProgress = $state(0);
  let searchWorkerError = $state('');
  let searchLoadError = $state('');
  let fallbackIds = $state<string[]>([]);
  /** The catalog that was last listed without a search. */
  let listedCatalog: CatalogBrowseEntry[] | undefined;
  let searchWorker = $state<Worker | null>(null);
  let searchRequest = 0;
  let searchGeneration = 0;
  let tooltipEntry = $state<CatalogBrowseEntry>();
  let pinnedTooltipItem = $state<CatalogEntry>();
  let pinnedColorScores = $state<string>();
  let pointerInsideTooltip = $state(false);
  let leftPinnedTile = false;
  type VariantIntent = RecipeView | 'select' | 'actions';
  let picker = $state<{ group: CatalogBrowseEntry; intent: VariantIntent }>();
  const touch = new ItemTouch();
  function openVariant(entry: CatalogBrowseEntry, intent: VariantIntent) {
    hideTooltip();
    picker = { group: entry, intent };
  }
  function openItemView(entry: CatalogBrowseEntry, view: RecipeView) {
    const item = touch.frozen(entry.id) ?? resolveCatalogVariant(entry, exactEntryById, $oreCycle);
    hideTooltip();
    clearItemTouch();
    if (entry.variantKind !== 'single') {
      openVariant(entry, view);
    } else {
      navigate?.(item.id, view);
    }
  }
  let tooltipX = $state(0);
  let tooltipY = $state(0);
  const searchableCatalog = $derived(catalog.filter((entry) => entry.searchable !== false));
  const filterOptions = $derived(
    catalogFilterOptions(searchableCatalog, !!controllers?.size).map((option) => ({
      ...option,
      icons: option.icons.map(
        (icon) => `${import.meta.env.BASE_URL}assets/item-filter/${icon}.png`,
      ),
    })),
  );
  /** Another version can lack the data of a filter. */
  const shownFilter = $derived(
    filterOptions.find(({ value }) => value === filter) ?? filterOptions[0]!,
  );
  function changeFilter(next: CatalogFilter) {
    filter = next;
    hideTooltip();
    clearItemTouch();
    trackEvent('catalog_filter_changed', { filter: next, search_context: searchContext });
  }
  // Sorting takes long on phones. The unfiltered list is the same object again when the
  // multiblocks arrive, so that it isn't sorted twice.
  const filteredCatalog = $derived.by(() => {
    const filtered = filterCatalog(searchableCatalog, shownFilter.value, controllers);
    return without ? filtered.filter(({ id }) => !without(id)) : filtered;
  });
  /** Items that differ only in their data share one entry of the list. */
  const withVariants = $derived(
    filteredCatalog.reduce((total, { variantCount }) => total + variantCount, 0),
  );
  const sortedCatalog = $derived(sortCatalog(filteredCatalog, sort, shuffleSeed));
  const orderedCatalog = $derived.by(() => {
    const first = reveal && sortedCatalog.find(({ id }) => id === reveal);
    return first ? [first, ...sortedCatalog.filter((entry) => entry !== first)] : sortedCatalog;
  });
  const orderRanks = $derived(new Map(orderedCatalog.map((entry, index) => [entry.id, index])));
  const visibleEntries = $derived(
    searchIds
      .map((id) => entryById.get(id))
      .filter((entry): entry is CatalogBrowseEntry => entry !== undefined),
  );

  $effect(() => {
    void query;
    hideTooltip();
  });

  const searchRequested = $derived(query.trim().length > 0);
  let initializedCatalog: CatalogBrowseEntry[] | undefined;
  let initializedOreDictionary = false;
  let initializedColors = false;
  const parsedQuery = $derived(parseCatalogSearchQuery(query));
  const needsOreDictionary = $derived(parsedQuery.needsOreDictionary);
  const needsColors = $derived(parsedQuery.needsColors);
  let guideOpen = $state(false);
  let guideOpener = $state<HTMLButtonElement>();
  let editedQuery = $state<string>();
  function editQuery(value: string) {
    editedQuery = value;
    query = value;
  }
  // Route restoration can replace the input without an edit.
  $effect(() => {
    if (editedQuery !== query) editedQuery = undefined;
  });
  const reportSearch = createSearchReporter('catalog_search');
  $effect(() =>
    reportSearch(
      editedQuery === query ? query : '',
      searchContext,
      {
        search_context: searchContext,
        filter: shownFilter.value,
        result_count: searchTotal,
        typo_corrected: searchCorrections.length > 0,
      },
      !searchPending && !searchLoadingMore,
    ),
  );

  // Browsing the sorted catalog needs neither a search index nor a worker scan.
  $effect(() => {
    const entries = orderedCatalog;
    if (searchRequested) return;
    listedCatalog = searchableCatalog;
    searchRequest += 1;
    const ids = entries.map((entry) => entry.id);
    fallbackIds = ids;
    searchIds = ids.slice(0, 60);
    searchTotal = entries.length;
    searchCorrections = [];
    searchPending = false;
    searchLoadingMore = false;
  });

  $effect(() => {
    const worker = searchWorker;
    const nextCatalog = searchableCatalog;
    const getDocuments = loadSearchDocuments;
    const includeOreDictionary =
      needsOreDictionary || (initializedCatalog === nextCatalog && initializedOreDictionary);
    const includeColors = needsColors || (initializedCatalog === nextCatalog && initializedColors);
    if (
      !worker ||
      !searchRequested ||
      (initializedCatalog === nextCatalog &&
        initializedOreDictionary === includeOreDictionary &&
        initializedColors === includeColors)
    )
      return;
    initializedCatalog = nextCatalog;
    initializedOreDictionary = includeOreDictionary;
    initializedColors = includeColors;
    const generation = ++searchGeneration;
    searchRequest += 1;
    // The list stays while its first search loads. A page that opens with a search has none.
    if (listedCatalog !== nextCatalog) {
      fallbackIds = [];
      searchIds = [];
      searchTotal = 0;
    }
    searchPending = true;
    searchLoadingMore = false;
    searchReady = false;
    searchInitProgress = 0;
    searchWorkerError = '';
    try {
      worker.postMessage({ type: 'init', generation });
    } catch (error) {
      handleSearchWorkerFailure(error);
      return;
    }
    const initialize = async () => {
      const nextDocuments = await getDocuments?.(includeOreDictionary);
      if (nextDocuments && includeColors)
        await addColorScores(nextDocuments, entryById, exactEntryById);
      for (let start = 0; start < nextCatalog.length; start += 1_000) {
        if (generation !== searchGeneration || worker !== searchWorker) return;
        const end = Math.min(start + 1_000, nextCatalog.length);
        if (nextDocuments) {
          worker.postMessage({
            type: 'appendDocuments',
            generation,
            documents: nextDocuments.slice(start, end),
            completed: end,
            total: nextDocuments.length,
          });
        } else {
          worker.postMessage({
            type: 'append',
            generation,
            catalog: nextCatalog.slice(start, end).map((entry) => ({
              id: entry.id,
              name: entry.name,
              mod: entry.mod,
              kind: entry.kind,
              numericId: entry.numericId,
              damage: entry.damage,
              members: entry.variantIds.map((id) => {
                const member = exactEntryById.get(id)!;
                return {
                  id: member.id,
                  name: member.name,
                  mod: member.mod,
                  variantLabel: entry.variantLabels?.[id],
                  rawTooltip: member.rawTooltip,
                  oreDictionaryIds: member.oreDictionaryIds,
                };
              }),
            })),
            completed: end,
            total: nextCatalog.length,
          });
        }
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }
      if (generation === searchGeneration && worker === searchWorker) {
        worker.postMessage({ type: 'finish', generation });
      }
    };
    void initialize().catch((error) => {
      if (generation === searchGeneration && worker === searchWorker)
        handleSearchWorkerFailure(error);
    });
  });

  $effect(() => {
    if (searchWorker && searchReady) {
      searchWorker.postMessage({
        type: 'order',
        generation: searchGeneration,
        ids: orderedCatalog.map((entry) => entry.id),
      });
    }
  });

  $effect(() => {
    void orderedCatalog;
    const nextQuery = query;
    const worker = searchWorker;
    const ready = searchReady;
    if (!worker || !ready || !nextQuery.trim()) return;
    searchPending = true;
    const request = ++searchRequest;
    searchLoadingMore = false;
    searchCorrections = [];
    const timeout = window.setTimeout(
      () => {
        worker.postMessage({
          type: 'search',
          generation: searchGeneration,
          id: request,
          query: nextQuery,
          offset: 0,
          limit: 60,
        });
      },
      nextQuery ? 80 : 0,
    );
    return () => window.clearTimeout(timeout);
  });

  async function fallbackSearch(nextQuery: string, request: number): Promise<void> {
    searchLoadError = '';
    searchPending = true;
    try {
      await buildFallbackResults(nextQuery, request);
    } catch (error) {
      if (request !== searchRequest) return;
      console.error('Catalog fallback search failed', error);
      searchLoadError = 'Search didn’t load. Check your connection.';
      searchIds = [];
      searchTotal = 0;
      searchPending = false;
      searchLoadingMore = false;
    }
  }

  async function buildFallbackResults(nextQuery: string, request: number): Promise<void> {
    const expression = parseCatalogSearchQuery(nextQuery);
    const ranks = orderRanks;
    const all = loadSearchDocuments
      ? await loadSearchDocuments(expression.needsOreDictionary)
      : buildCatalogSearchDocuments(
          searchableCatalog,
          [...exactEntryById.values()],
          exactEntryById,
        );
    if (expression.needsColors) await addColorScores(all, entryById, exactEntryById);
    if (request !== searchRequest) return;
    const documents = all.filter(({ id }) => ranks.has(id));
    const matches: CatalogSearchDocument[] = [];
    for (let start = 0; start < documents.length; start += 1_000) {
      for (const document of documents.slice(start, start + 1_000)) {
        if (catalogDocumentMatches(document, expression)) {
          matches.push(document);
        }
      }
      await new Promise((resolve) => window.setTimeout(resolve, 0));
      if (request !== searchRequest) return;
    }
    const compareOrder = (a: CatalogSearchDocument, b: CatalogSearchDocument) =>
      ranks.get(a.id)! - ranks.get(b.id)!;
    let corrections: TypoCorrection[] = [];
    const plainText = plainNameQuery(expression);
    if (matches.length === 0 && plainText) {
      if (fallbackTypoIndex?.ranks !== ranks) {
        fallbackTypoIndex = { ranks, index: buildTypoIndex(documents) };
      }
      const fallback = typoTolerantMatches(
        documents,
        plainText,
        fallbackTypoIndex.index,
        compareOrder,
      );
      matches.push(...fallback.matches);
      corrections = fallback.corrections;
    } else {
      sortSearchMatches(matches, expression, compareOrder);
    }
    const ids = matches.map((match) => match.id);
    if (request !== searchRequest) return;
    searchCorrections = corrections;
    fallbackIds = ids;
    searchIds = ids.slice(0, 60);
    searchTotal = matches.length;
    searchPending = false;
    searchLoadingMore = false;
  }

  function handleSearchWorkerFailure(error: unknown): void {
    console.error('Catalog search worker failed', error);
    searchWorkerError = 'Search is running in a simpler mode. Some matches may be missing.';
    searchReady = false;
    searchPending = false;
    searchLoadingMore = false;
  }

  $effect(() => {
    void orderedCatalog;
    const nextQuery = query;
    if (!searchWorkerError || searchReady) return;
    const request = ++searchRequest;
    void fallbackSearch(nextQuery, request);
  });

  let arrivedUnder: CatalogBrowseEntry | undefined;
  function showPointerTooltip(event: PointerEvent, entry: CatalogBrowseEntry) {
    if (event.pointerType === 'touch' || pinnedTooltipItem) return;
    // A list that opens under a resting pointer waits for the pointer to move.
    arrivedUnder = event.movementX || event.movementY ? undefined : entry;
    if (arrivedUnder) return;
    tooltipEntry = entry;
    tooltipX = event.clientX;
    tooltipY = event.clientY;
  }

  function movePointerTooltip(event: PointerEvent, entry: CatalogBrowseEntry) {
    if (arrivedUnder === entry) showPointerTooltip(event, entry);
    if (!tooltipEntry || pinnedTooltipItem || event.pointerType === 'touch') return;
    tooltipX = event.clientX;
    tooltipY = event.clientY;
  }

  function showFocusTooltip(event: FocusEvent, entry: CatalogBrowseEntry) {
    if (pinnedTooltipItem) return;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    tooltipEntry = entry;
    tooltipX = rect.right;
    tooltipY = rect.bottom;
  }

  function hideTooltip() {
    tooltipEntry = undefined;
    pinnedTooltipItem = undefined;
    leftPinnedTile = false;
    pointerInsideTooltip = false;
  }

  function leaveTooltipTile() {
    if (pinnedTooltipItem) leftPinnedTile = true;
    else hideTooltip();
  }

  $effect(() => {
    const entry = tooltipEntry;
    const pin = searchContext === 'catalog' && keyboardModifiers.shift;
    const inside = pointerInsideTooltip;
    untrack(() => {
      if (pin && entry) {
        pinnedTooltipItem ??= resolveCatalogVariant(entry, exactEntryById, $oreCycle);
      } else if (pinnedTooltipItem && !inside) {
        if (leftPinnedTile) hideTooltip();
        else pinnedTooltipItem = undefined;
      }
    });
  });

  $effect(() => {
    const item = pinnedTooltipItem;
    pinnedColorScores = undefined;
    if (!item) return;
    void blockColorScores(item).then(
      (scores) => {
        if (item === pinnedTooltipItem) pinnedColorScores = scores;
      },
      (error: unknown) => console.warn('Unable to load block colors', error),
    );
  });

  function hasDescription(entry: CatalogBrowseEntry): boolean {
    if (entry.formula?.trim()) return true;
    if (entry.formattedTooltip)
      return entry.formattedTooltip.some((line) =>
        line.segments.some((segment) => segment.text.trim()),
      );
    if (entry.rawTooltip !== undefined && entry.rawTooltip !== null)
      return !!minecraftHtmlPlainText(entry.rawTooltip).trim();
    return entry.tooltip.some((line) => line.trim());
  }
  const variantSummary = (entry: CatalogBrowseEntry) =>
    `${entry.variantCount.toLocaleString()} variants`;

  function variantAction(entry: CatalogBrowseEntry): string | undefined {
    if (entry.variantKind === 'single') return undefined;
    return mouseHint(`Click to choose one of ${variantSummary(entry)}`);
  }

  function requestMoreItems() {
    if (searchPending || searchLoadingMore || searchIds.length >= searchTotal) return;
    if (!query.trim() || searchWorkerError) {
      searchIds = fallbackIds.slice(0, Math.min(searchIds.length + 60, fallbackIds.length));
      return;
    }
    if (!searchWorker) return;
    searchLoadingMore = true;
    searchWorker.postMessage({
      type: 'search',
      generation: searchGeneration,
      id: searchRequest,
      query,
      offset: searchIds.length,
      limit: 60,
    });
  }

  function loadMoreItems(node: HTMLElement) {
    if (!('IntersectionObserver' in window)) return;
    const root = node.closest('.item-grid');
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) requestMoreItems();
      },
      { root, rootMargin: '400px 0px' },
    );
    observer.observe(node);
    return { destroy: () => observer.disconnect() };
  }

  function clampSidebarWidth(width: number): number {
    return Math.round(Math.max(300, Math.min(width, Math.min(720, window.innerWidth - 360))));
  }

  function saveSidebarWidth() {
    try {
      localStorage.setItem('gtnh-sidebar-width', String(sidebarWidth));
    } catch {
      // Resizing still works when storage is unavailable.
    }
  }

  function startResize(event: PointerEvent) {
    if (window.innerWidth <= 800) return;
    sidebarResizing = true;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function moveResize(event: PointerEvent) {
    if (!sidebarResizing) return;
    sidebarWidth = clampSidebarWidth(event.clientX);
  }

  function stopResize(event: PointerEvent) {
    if (!sidebarResizing) return;
    sidebarResizing = false;
    const target = event.currentTarget as HTMLElement;
    if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
    saveSidebarWidth();
  }

  function resizeWithKeyboard(event: KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    sidebarWidth = clampSidebarWidth(sidebarWidth + (event.key === 'ArrowRight' ? 20 : -20));
    saveSidebarWidth();
  }

  onMount(() => {
    try {
      shuffleSeed = crypto.getRandomValues(new Uint32Array(1))[0]!;
      const storedSort = localStorage.getItem('gtnh-catalog-sort');
      if (isCatalogSort(storedSort)) sort = storedSort;
      const storedLayout = localStorage.getItem('gtnh-catalog-layout');
      if (storedLayout === 'list' || storedLayout === 'grid') layout = storedLayout;
      const storedWidth = Number(localStorage.getItem('gtnh-sidebar-width'));
      if (Number.isFinite(storedWidth) && storedWidth > 0) {
        sidebarWidth = clampSidebarWidth(storedWidth);
      }
    } catch {
      // Use the default width when storage is unavailable.
    }
    const worker = new Worker(new URL('../../workers/search.worker.ts', import.meta.url), {
      type: 'module',
    });
    searchWorker = worker;
    worker.onmessage = (
      event: MessageEvent<
        | { type: 'ready'; generation: number }
        | { type: 'progress'; generation: number; completed: number; total: number }
        | {
            type: 'results';
            generation: number;
            id: number;
            offset: number;
            total: number;
            ids: string[];
            corrections: TypoCorrection[];
          }
      >,
    ) => {
      if (event.data.generation !== searchGeneration) return;
      if (event.data.type === 'progress') {
        searchInitProgress =
          event.data.total > 0 ? Math.round((event.data.completed / event.data.total) * 100) : 100;
        return;
      }
      if (event.data.type === 'ready') {
        searchReady = true;
        searchInitProgress = 100;
        return;
      }
      if (event.data.id !== searchRequest || !query.trim()) return;
      searchIds = event.data.offset === 0 ? event.data.ids : [...searchIds, ...event.data.ids];
      searchTotal = event.data.total;
      searchCorrections = event.data.corrections ?? [];
      searchPending = false;
      searchLoadingMore = false;
    };
    worker.onerror = (event) => {
      handleSearchWorkerFailure(event);
    };
    return () => {
      worker.terminate();
      searchReady = false;
      if (searchWorker === worker) searchWorker = null;
    };
  });
</script>

<aside class="catalog-sidebar" class:mobile-hidden={detailsOpen}>
  <div class="search-wrap">
    <SearchField
      bind:input={searchInput}
      bind:value={() => query, editQuery}
      placeholder="Search items, fluids, or @mod…"
      label="Search catalog"
      syntax
      {correctedWords}
      autofocus
      shortcut="Ctrl K"
    />
  </div>
  <div class="sort-bar">
    <button
      class="search-help"
      bind:this={guideOpener}
      onclick={() => {
        guideOpen = true;
        trackEvent('search_help_opened', { search_context: searchContext });
      }}>Search syntax</button
    >
    <Select
      label="Sort items"
      options={catalogSortOptions}
      bind:value={() => sort, (value) => changeSort(value)}
    />
    <button
      class="mc-button icon-button reshuffle"
      aria-label={sort === 'shuffle' ? 'Reshuffle items' : 'Shuffle items'}
      title={sort === 'shuffle' ? 'Reshuffle items' : 'Shuffle items'}
      onclick={() => changeSort('shuffle', true)}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"
        ><path
          d="M4 6h3c4 0 6 12 10 12h3m-4-4 4 4-4 4M4 18h3c1.5 0 2.7-1.7 4-4m2-4c1.3-2.3 2.5-4 4-4h3m-4-4 4 4-4 4"
        /></svg
      >
    </button>
  </div>
  <div class="result-bar">
    <span>
      {#if searchPending && !searchReady}
        Loading items
      {:else}
        {searchTotal.toLocaleString()}
        {shownFilter.counted[searchTotal === 1 ? 0 : 1]}
        {#if !searchRequested && withVariants > searchTotal}
          <span class="with-variants">({withVariants.toLocaleString()} with variants)</span>
        {/if}
      {/if}
    </span>
    <Select
      label="Show"
      options={filterOptions}
      bind:value={() => shownFilter.value, (value) => changeFilter(value)}
      highlighted={shownFilter.value !== 'all'}
    />
    <span class="layout-switch" role="group" aria-label="Catalogue layout">
      <button
        class="mc-button icon-button"
        aria-label="List view"
        title="List view"
        aria-pressed={layout === 'list'}
        onclick={() => setLayout('list')}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true"
          ><path d="M3 5h1M3 10h1M3 15h1M8 5h9M8 10h9M8 15h9" /></svg
        >
      </button>
      <button
        class="mc-button icon-button"
        aria-label="Grid view"
        title="Grid view"
        aria-pressed={layout === 'grid'}
        onclick={() => setLayout('grid')}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true"
          ><path d="M3 3h5v5H3zM12 3h5v5h-5zM3 12h5v5H3zM12 12h5v5h-5z" /></svg
        >
      </button>
    </span>
    {#if searchPending && visibleEntries.length}<span class="search-progress"
        ><ProgressBar
          label="Searching"
          thin
          value={searchReady || !searchInitProgress ? undefined : searchInitProgress}
        /></span
      >{/if}
  </div>
  {#if searchCorrections.length > 0 && !searchPending}
    <p class="catalog-note" role="status">
      No exact matches. Showing results for
      {#each searchCorrections as correction, index (correction.from)}{index > 0 ? ', ' : ' '}<b
          >{correction.to.slice(0, 2).join(' / ')}</b
        >{/each}.
    </p>
  {/if}
  {#if searchWorkerError}
    <p class="catalog-note search-fallback-note" role="status">
      {searchLoadError || searchWorkerError}
      {#if searchLoadError}<button
          onclick={() => {
            void fallbackSearch(query, ++searchRequest);
          }}>Try again</button
        >{/if}
    </p>
  {/if}
  <div class="item-grid" class:list-view={layout === 'list'} class:grid-view={layout === 'grid'}>
    {#if searchPending && visibleEntries.length === 0}
      <LoadingProgress title="Loading items…" progress={searchInitProgress || undefined} />
    {:else}
      {#each visibleEntries as entry (entry.id)}
        {@const description = hasDescription(entry)}
        <div
          class="catalog-item"
          data-guide={entry.id === reveal || undefined}
          class:with-actions={layout === 'list' && searchContext === 'catalog' && !!navigate}
          class:active={(detailsOpen || searchContext !== 'catalog') &&
            entry.variantIds.includes(selected?.id ?? '')}
        >
          <button
            class:active={(detailsOpen || searchContext !== 'catalog') &&
              entry.variantIds.includes(selected?.id ?? '')}
            class="item-tile"
            aria-label={entry.name}
            use:touch.action={{
              key: entry.id,
              entry: resolveCatalogVariant(entry, exactEntryById, $oreCycle),
              enabled: searchContext === 'catalog',
              clearHover: hideTooltip,
              activate: (item) =>
                entry.variantKind !== 'single' ? openVariant(entry, 'select') : select(item.id),
              hold: (item) => {
                if (entry.variantKind !== 'single') openVariant(entry, 'actions');
                else if (navigate) openItemActions(item, navigate);
              },
            }}
            onpointerenter={(event) => showPointerTooltip(event, entry)}
            onpointermove={(event) => movePointerTooltip(event, entry)}
            onpointerleave={leaveTooltipTile}
            onfocus={(event) => showFocusTooltip(event, entry)}
            onblur={leaveTooltipTile}
            onclick={() => {
              hideTooltip();
              if (entry.variantKind !== 'single') openVariant(entry, 'select');
              else select(entry.variantIds[0]!);
            }}
          >
            <CatalogVariantIcon
              {entry}
              exactEntries={exactEntryById}
              size={56}
              frozen={touch.frozen(entry.id)}
            />
            <span class="item-summary" class:has-variants={entry.variantKind !== 'single'}>
              <strong>{entry.name}</strong>
              {#if entry.variantKind !== 'single'}<small>{variantSummary(entry)}</small>{/if}
              {#if description}<span class="tooltip-preview">
                  {#if entry.formula}<b>{entry.formula}</b>{/if}
                  <MinecraftText
                    lines={entry.formattedTooltip}
                    raw={entry.rawTooltip}
                    fallback={entry.tooltip}
                  />
                </span>
              {/if}<small class="item-mod">{entry.mod}</small>
            </span>
            {#if layout !== 'list' || searchContext !== 'catalog' || !navigate}<span
                class="row-arrow">›</span
              >{/if}
          </button>
          {#if layout === 'list' && searchContext === 'catalog' && navigate}
            <div class="catalog-item-actions">
              <button
                class="mc-button catalog-action"
                aria-label="Recipes for {entry.name}"
                onclick={() => openItemView(entry, 'recipes')}>Recipes</button
              >
              <button
                class="mc-button catalog-action"
                aria-label="Usages for {entry.name}"
                onclick={() => openItemView(entry, 'usages')}>Usages</button
              >
            </div>
          {/if}
        </div>
      {:else}
        <EmptyState
          title={`No ${shownFilter.value === 'all' ? 'items' : shownFilter.counted[1]} found`}
          text="Try fewer words, or a different @mod."
        >
          {#if shownFilter.value !== 'all'}
            <button class="mc-button" onclick={() => changeFilter('all')}>Show all</button>
          {/if}
        </EmptyState>
      {/each}
      {#if visibleEntries.length < searchTotal}
        <button class="mc-button item-more" use:loadMoreItems onclick={requestMoreItems}>
          {searchLoadingMore
            ? 'Loading more items…'
            : `Showing ${visibleEntries.length.toLocaleString()} of ${searchTotal.toLocaleString()} · Load next 60`}
        </button>
      {/if}
    {/if}
  </div>
  <button
    class="sidebar-resizer"
    aria-label="Resize item sidebar"
    title="Drag to resize item sidebar"
    onpointerdown={startResize}
    onpointermove={moveResize}
    onpointerup={stopResize}
    onpointercancel={stopResize}
    onkeydown={resizeWithKeyboard}><span></span></button
  >
</aside>

{#if tooltipEntry}
  {@const entry =
    pinnedTooltipItem ?? resolveCatalogVariant(tooltipEntry, exactEntryById, $oreCycle)}
  <FloatingCatalogTooltip
    {entry}
    x={tooltipX}
    y={tooltipY}
    action={variantAction(tooltipEntry)}
    interactive={!!pinnedTooltipItem}
    onPointerPresence={(inside) => (pointerInsideTooltip = inside)}
    colorScores={pinnedColorScores}
  />
{/if}

{#if picker}
  <VariantPicker
    group={picker.group}
    entries={exactEntryById}
    close={() => (picker = undefined)}
    select={(id) => {
      const intent = picker?.intent;
      picker = undefined;
      const entry = exactEntryById.get(id);
      if (intent && intent !== 'select' && intent !== 'actions' && navigate) navigate(id, intent);
      else if (intent === 'actions' && entry && navigate) openItemActions(entry, navigate);
      else select(id);
    }}
  />
{/if}

{#if guideOpen}<SearchGuide close={() => (guideOpen = false)} opener={guideOpener} />{/if}

<style>
  .search-wrap {
    flex: none;
    padding: 14px 14px 10px;
  }
  .sort-bar {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    padding: 0 14px 6px;
  }
  .sort-bar :global(.select) {
    min-width: 0;
  }
  .search-help {
    min-height: 40px;
    margin-right: auto;
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
    white-space: nowrap;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }
  .search-help:hover {
    color: var(--color-text-secondary);
  }
  .result-bar {
    position: relative;
    display: flex;
    flex: none;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    padding: 0 14px 8px;
    border-bottom: 1px solid var(--color-border-subtle);
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
  }
  .result-bar {
    container-type: inline-size;
  }
  .result-bar :global(.select) {
    margin-left: auto;
  }
  .with-variants {
    white-space: nowrap;
  }
  /* The count says the same where there is little room. */
  @container (max-width: 480px) {
    .result-bar :global(.chosen) {
      display: none;
    }
  }
  .layout-switch {
    display: flex;
    gap: 6px;
  }
  /* Over the divider, so results don't move while a search runs. */
  .search-progress {
    position: absolute;
    inset: auto 0 -3px;
    z-index: 1;
    animation: search-progress-appear 0s 0.2s backwards;
  }
  @keyframes search-progress-appear {
    from {
      visibility: hidden;
    }
  }
  .catalog-note {
    flex: none;
    margin: 0;
    padding: 8px 14px 4px;
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
    line-height: 1.4;
  }
  .catalog-note b {
    font-weight: 600;
    color: var(--color-text);
  }
  .catalog-note button {
    margin-left: 4px;
    padding: 4px;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
  .item-grid {
    min-width: 0;
    overflow: auto;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
    align-content: start;
    padding: 11px;
    gap: 5px;
    scrollbar-color: var(--neutral-43) transparent;
  }
  .item-tile {
    min-width: 0;
    min-height: 108px;
    padding: 8px 3px 5px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    border: 1px solid transparent;
    background: transparent;
    cursor: pointer;
    overflow: hidden;
    text-align: center;
  }
  .item-tile:hover {
    background: var(--neutral-27);
  }
  .item-tile.active {
    border-color: var(--neutral-51);
    background: var(--color-surface-raised);
  }
  .item-summary {
    display: flex;
    width: 100%;
    min-width: 0;
    flex-direction: column;
    gap: 3px;
    overflow: hidden;
  }
  .item-summary strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font:
      400 9px/13px Minecraft,
      monospace;
    color: var(--neutral-89);
    text-shadow: 1px 1px var(--neutral-25);
  }
  .item-summary small {
    width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
    line-height: 16px;
  }
  .tooltip-preview,
  .row-arrow {
    display: none;
  }
  .item-more {
    grid-column: 1/-1;
    width: min(420px, calc(100% - 20px));
    min-height: 46px;
    margin: 14px auto 20px;
  }
  .item-grid.list-view {
    grid-template-columns: 1fr;
    padding: 0;
    gap: 0;
  }
  .item-grid.list-view .item-more {
    width: calc(100% - 24px);
    margin: 12px;
    flex: none;
  }
  .item-grid.list-view .item-tile {
    height: 96px;
    flex: none;
    min-height: 96px;
    width: 100%;
    padding: 8px 12px;
    display: grid;
    grid-template-columns: 58px minmax(0, 1fr) 24px;
    align-items: center;
    gap: 16px;
    border: 0;
    text-align: left;
  }
  .item-grid.list-view .item-tile:hover,
  .item-grid.list-view .item-tile.active {
    background: var(--neutral-27);
  }
  .item-grid.list-view .item-summary strong {
    font:
      700 16px/20px Minecraft,
      monospace;
    color: var(--color-text);
    text-shadow: 2px 2px var(--neutral-25);
  }
  /* One whole line of the description; the item page shows the rest. */
  .item-grid.list-view .tooltip-preview {
    display: block;
    overflow: hidden;
    color: var(--mauve-72);
    font:
      400 12px/16px Minecraft,
      monospace;
    text-shadow: 1px 1px var(--mc-text-shadow);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .item-grid.list-view .tooltip-preview :global(:is(.minecraft-text, .minecraft-line:not(.empty))) {
    display: inline;
  }
  .item-grid.list-view .tooltip-preview :global(.minecraft-line:not(.empty) ~ .minecraft-line) {
    display: none;
  }
  .item-grid.list-view .tooltip-preview b {
    margin-right: 5px;
    color: var(--color-text-strong);
    font: inherit;
  }
  .item-grid.list-view .row-arrow {
    display: block;
    color: var(--neutral-57);
    font-size: 25px;
  }

  .item-mod {
    display: none;
  }
  .item-grid.list-view .item-summary .item-mod {
    display: block;
    color: var(--blue-56);
    font:
      400 12px/16px Minecraft,
      monospace;
    text-shadow: 1px 1px var(--neutral-25);
  }

  .catalog-item {
    min-width: 0;
  }
  .item-grid.grid-view .catalog-item .item-tile {
    width: 100%;
    height: 100%;
  }
  .item-grid.list-view .catalog-item {
    border-bottom: 1px solid var(--neutral-32);
  }
  .item-grid.list-view .catalog-item.with-actions {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 80px;
    align-items: center;
    padding-right: 10px;
  }
  .item-grid.list-view .catalog-item.with-actions .item-tile {
    grid-template-columns: 58px minmax(0, 1fr);
    padding-right: 8px;
  }
  .item-grid.list-view .catalog-item:is(:hover, .active) {
    background: var(--neutral-27);
  }
  .catalog-item-actions {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 0;
  }
  .tooltip-preview :global(.minecraft-line.empty) {
    display: none;
  }
</style>
