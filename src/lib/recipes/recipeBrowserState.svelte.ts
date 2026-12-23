import { trackEvent } from '../analytics';
import { meteorOreMaterial } from '../special/specialMatching';
import { onMount, untrack } from 'svelte';
import { recipeViewCount } from './recipeCounts';
import {
  loadOreDiagramIndex,
  oreDiagramMatches,
  oreSceneBounds,
  type OreDiagramIndex,
  type OreScene,
} from '../special/oreDiagram';
import { RECIPE_UI_SCALE } from './machineUi';
import { toRecipeSearchCatalogEntry, toRecipeSearchRecord } from './recipeSearch';
import {
  specialLabel,
  compareLegacySpecialViewTypes,
  isSpecialViewEnabled,
  specialLookupMatchesView,
  specialRepository,
  specialSearchText,
  type SpecialLoadProgress,
  type SpecialRecord,
  type SpecialViewType,
  type SpecialRepository,
} from '../special/specialData';
import type { DatasetRepository } from '../dataset/dataset';
import type { CatalogEntry, Recipe, RecipeView, SpecialScope } from '../types';
import type { PackedNeiHandler } from '../dataset/datasetSchema';

/** One tab of the recipe screen: an NEI handler, or an app-only view after them. */
export interface BrowserTab {
  kind: 'recipes' | 'special';
  /** Recipe tab key (`Recipe.tab`) or special view ID. */
  key: string;
  label: string;
  count: number;
  handler?: PackedNeiHandler;
  /** Item drawn as the tab icon (HandlerInfo item, or the legacy crafter). */
  iconId?: string;
  /** Text NEI draws without a HandlerInfo icon. */
  glyph?: string;
  /** Not an NEI tab (Quests, or a view without a registry entry). */
  appOnly?: boolean;
  /** The item is this handler's catalyst, so the tab lists all its recipes. */
  catalyst?: boolean;
}

/** Enough to browse, and light enough for a phone. Whole chunks load, so a list can be longer. */
const CATALYST_LIST_LIMIT = 5_000;

/** Recipe tab key: the NEI handler, else the recipe type for older datasets. */
export function recipeTabKey(recipe: Recipe): string {
  return recipe.tab ?? recipe.type;
}

interface RecipeBrowserContext {
  repository: () => DatasetRepository;
  selected: () => CatalogEntry;
  catalogEntry: (id: string) => CatalogEntry | undefined;
  mode: () => RecipeView;
  active: () => boolean;
  detailReady?: () => boolean;
  specialType?: () => string;
  specialScope?: () => SpecialScope;
  /** Recipe filter from the link; it only applies to recipe tabs. */
  recipeFilter?: () => string;
  onSpecialNavigation?: (specialType: string, specialScope: SpecialScope) => void;
  extraSpecial?: () => SpecialRepository | undefined;
}

export class RecipeBrowserState {
  allRecipes = $state.raw<Recipe[]>([]);
  recipeLoading = $state(false);
  itemDataLoading = $state(false);
  recipeError = $state('');
  recipeLoadedShards = $state(0);
  recipeTotalShards = $state(0);
  recipePage = $state(0);
  recipeQuery = $state('');
  recipeFilter = $state('');
  type = $state('');
  specialType = $state('');
  specialScope = $state<SpecialScope>('item');
  specialRecords = $state.raw<SpecialRecord[]>([]);
  private nativeTabCounts = $state.raw<Record<string, number>>();
  specialLoading = $state(false);
  specialError = $state('');
  specialLoadedShards = $state(0);
  specialTotalShards = $state(0);
  specialPage = $state(0);
  specialQuery = $state('');
  specialFilter = $state('');
  readonly recipePageSize = 20;
  private oreColumns = $state(1);
  get specialPageSize(): number {
    return this.specialType === 'gt-ore-processing' ? this.oreColumns : 20;
  }
  get oreCardWidth(): number {
    return this.specialRecords.reduce((width, record) => {
      const scene = (record.payload as { nativeScene?: OreScene }).nativeScene;
      return scene ? Math.max(width, oreSceneBounds(scene).width * RECIPE_UI_SCALE + 32) : width;
    }, 480);
  }
  setOreColumns(columns: number) {
    if (columns === this.oreColumns) return;
    if (this.specialType === 'gt-ore-processing')
      this.specialPage = Math.floor((this.specialPage * this.oreColumns) / columns);
    this.oreColumns = columns;
  }

  private loadedRecipeCounts = $state<Record<string, number>>({});
  private oreDiagramIndex = $state.raw<OreDiagramIndex>();
  private loadedSpecialCounts = $state<Record<string, number>>({});
  private recipeDebouncePending = $state(false);
  private recipeWorkerPending = $state(false);
  private recipeSearchIds = $state<string[]>([]);
  private recipeSearchTotalValue = $state(0);
  private requestedQuery = '';
  /** The filter the current list answers. Undefined until the first answer. */
  answeredQuery = $state<string>();
  private recipeSearchGeneration = $state(0);
  private recipeIndexRevision = $state(0);
  private recipeSearchReady = $state(false);
  private recipeWorkerMounted = $state(false);
  private recipeSearchWorker: Worker | null = null;
  private recipeCatalogDatasetId = '';
  private recipeCatalogSent = new Set<string>();
  private recipeAbortController: AbortController | null = null;
  private recipeRequest = 0;
  /** The catalyst tab whose list is in allRecipes, and how many of it. */
  private loadedCatalyst = $state('');
  loadedCatalystCount = $state(0);
  private ownUsagesLoaded = $state(false);
  private recipeSearchRequest = 0;
  private specialAbortController: AbortController | null = null;
  private specialRequest = 0;
  private visibleSpecial = '';
  private specialCache = new Map<
    string,
    {
      records: SpecialRecord[];
      totalShards: number;
    }
  >();
  /**
   * The selected goods and top-level direction are the context for both
   * normal recipes and NEI special pages.  A special tab is a local choice
   * within that context; it must not leak when App navigates to another item
   * or switches Recipes/Usages.
   */
  private lastRecipeContextKey: string | undefined;
  /** Context (direction and item) in which the user picked a tab themselves. */
  private tabChoiceContext: string | undefined;
  /** The special tab was opened because it is NEI's first, not chosen. */
  private openedAutomatically = false;

  constructor(private readonly context: RecipeBrowserContext) {
    this.specialType = context.specialType?.() ?? '';
    this.specialScope = context.specialScope?.() ?? 'item';

    $effect(() => {
      const selected = this.context.selected();
      const mode = this.context.mode();
      void selected.id;
      void mode;
      void this.type;
      void this.recipeFilter;
      void this.specialType;
      void this.specialScope;
      void this.specialFilter;
      this.recipePage = 0;
      this.specialPage = 0;
    });

    $effect(() => {
      const externalSpecialType = this.context.specialType?.() ?? '';
      const externalSpecialScope = this.context.specialScope?.() ?? 'item';
      if (externalSpecialType === this.specialType && externalSpecialScope === this.specialScope)
        return;
      this.specialType = externalSpecialType;
      this.specialScope = externalSpecialType ? externalSpecialScope : 'item';
      this.specialQuery = '';
      this.specialFilter = '';
      this.specialPage = 0;
      if (this.context.active()) untrack(() => void this.refresh());
    });

    $effect(() => {
      const nextQuery = this.recipeQuery;
      this.recipeDebouncePending = nextQuery !== this.recipeFilter;
      const timeout = window.setTimeout(
        () => {
          this.recipeFilter = nextQuery;
          this.recipeDebouncePending = false;
        },
        nextQuery ? 100 : 0,
      );
      return () => window.clearTimeout(timeout);
    });

    $effect(() => {
      const nextQuery = this.specialQuery;
      const timeout = window.setTimeout(
        () => {
          this.specialFilter = nextQuery;
        },
        nextQuery ? 100 : 0,
      );
      return () => window.clearTimeout(timeout);
    });

    $effect(() => {
      const generation = this.recipeSearchGeneration;
      void this.recipeIndexRevision;
      const query = this.recipeFilter;
      const recipeType = this.type;
      const page = this.recipePage;
      const active = this.context.active();
      if (!active || !this.recipeSearchReady || !this.recipeSearchWorker || !recipeType) {
        this.recipeWorkerPending = false;
        return;
      }
      const request = ++this.recipeSearchRequest;
      this.recipeWorkerPending = true;
      this.requestedQuery = query;
      this.recipeSearchWorker.postMessage({
        type: 'search',
        generation,
        id: request,
        query,
        recipeType,
        offset: page * this.recipePageSize,
        limit: this.recipePageSize,
      });
    });

    $effect(() => {
      const repository = this.context.repository();
      const active = this.context.active();
      if (!this.recipeWorkerMounted || !active) return;
      if (this.recipeSearchReady && this.recipeCatalogDatasetId === repository.datasetId) return;
      untrack(() => {
        this.loadedRecipeCounts = {};
        this.initializeRecipeSearch();
      });
    });

    $effect(() => {
      const repository = this.context.repository();
      const selected = this.context.selected();
      const mode = this.context.mode();
      const active = this.context.active();
      const detailReady = this.context.detailReady?.() ?? true;
      if (!active || !detailReady || !this.recipeSearchReady) {
        if (!active || !detailReady) this.visibleSpecial = '';
        this.recipeAbortController?.abort();
        this.specialAbortController?.abort();
        return;
      }
      void repository;
      void selected.id;
      void mode;
      untrack(() => void this.refresh());
    });

    onMount(() => this.mountWorker());
  }

  get related(): Recipe[] {
    return this.allRecipes;
  }

  /** Recipe map of the open tab, which category tabs share. Empty without a recipe tab. */
  get recipeType(): string {
    return this.related.find((recipe) => recipeTabKey(recipe) === this.type)?.type ?? '';
  }

  get types(): string[] {
    return [...new Set(this.related.map(recipeTabKey))];
  }

  /** Handlers whose Usages show all their recipes because the item is a catalyst. */
  get catalystHandlers(): PackedNeiHandler[] {
    if (this.context.mode() !== 'usages') return [];
    return this.context
      .repository()
      .neiRegistry.catalystHandlers(this.context.selected().id, 'usages')
      .filter((handler) => handler.recipeTypeIds.length > 0);
  }

  private isSpecialCatalyst(view: RecipeView, viewType: string): boolean {
    if (view !== 'usages') return false;
    const registry = this.context.repository().neiRegistry;
    return registry
      .catalystHandlers(this.context.selected().id, view)
      .some((handler) => handler.specialViewTypeId === viewType);
  }

  /**
   * The tab row. With an NEI registry: NEI's handlers in NEI's order
   * (see neiHandlerRegistry.ts), then recipes no handler shows in this
   * direction, then app-only views. Without one: recipe types in load order,
   * then special views (legacy-tab-order).
   */
  get tabs(): BrowserTab[] {
    const registry = this.context.repository().neiRegistry;
    const recipeCounts = new Map<string, number>();
    const recipeSample = new Map<string, Recipe>();
    for (const recipe of this.related) {
      const key = recipeTabKey(recipe);
      recipeCounts.set(key, (recipeCounts.get(key) ?? 0) + 1);
      if (!recipeSample.has(key)) recipeSample.set(key, recipe);
    }
    const mode = this.context.mode();
    const specialTypes = this.specialTypes;
    const specialTab = (viewType: SpecialViewType): BrowserTab => ({
      kind: 'special',
      key: viewType.id,
      label: viewType.shortLabel ?? viewType.label,
      count: this.specialCount(mode, viewType.id) ?? 0,
      iconId: viewType.iconId,
      glyph: viewType.glyph,
    });
    const legacyRecipeTab = (key: string): BrowserTab => ({
      kind: 'recipes',
      key,
      label: recipeSample.get(key)?.tabLabel ?? key,
      count: recipeCounts.get(key) ?? 0,
      iconId: recipeSample.get(key)?.typeIconId,
    });
    if (!registry.available || mode === 'machineUsages')
      return [...[...recipeCounts.keys()].map(legacyRecipeTab), ...specialTypes.map(specialTab)];
    const direction = mode === 'recipes' ? 'recipes' : 'usages';
    const catalysts = new Set(this.catalystHandlers.map((handler) => handler.id));
    // A catalyst's list loads when its tab opens, but NEI shows the tab at once.
    if (this.ownUsagesLoaded)
      for (const id of catalysts)
        recipeCounts.set(id, this.context.repository().handlerRecipeCount(id));
    const specialByHandler = new Map<string, SpecialViewType>();
    const appOnly: BrowserTab[] = [];
    for (const viewType of specialTypes) {
      const handler = registry.handlerForSpecialView(viewType.id);
      if (handler) specialByHandler.set(handler.id, viewType);
      else appOnly.push({ ...specialTab(viewType), appOnly: true });
    }
    const ordered = registry.tabs(direction, [
      ...[...recipeCounts].map(([key, count]) => ({ key, count, catalyst: catalysts.has(key) })),
      ...[...specialByHandler].map(([key, viewType]) => ({
        key,
        count: this.specialCount(mode, viewType.id) ?? 0,
      })),
    ]);
    const shown = new Set(ordered.map((tab) => tab.key));
    return [
      ...ordered.map((tab): BrowserTab => {
        const viewType = specialByHandler.get(tab.key);
        const icon = tab.iconGoodsId ?? (viewType?.iconId || undefined);
        return viewType
          ? {
              ...specialTab(viewType),
              label: tab.label,
              handler: tab.handler,
              iconId: icon,
              glyph: tab.glyph,
            }
          : {
              kind: 'recipes',
              key: tab.key,
              label: tab.label,
              count: tab.count,
              handler: tab.handler,
              iconId: icon,
              glyph: tab.glyph,
              ...(tab.catalyst ? { catalyst: true } : {}),
            };
      }),
      // Recipes that no NEI handler shows in this direction stay reachable after its tabs.
      ...[...recipeCounts.keys()]
        .filter((key) => {
          const handler = registry.handler(key);
          return !shown.has(key) && (!handler || (direction === 'usages' && handler.recipesOnly));
        })
        .map((key) => ({
          ...legacyRecipeTab(key),
          label: recipeSample.get(key)!.type,
          appOnly: true,
        })),
      ...appOnly,
    ];
  }

  get specialTypes(): SpecialViewType[] {
    const repository = specialRepository(this.context.repository());
    const serviceIcons = new Map(
      (repository.specialServiceIcons ?? []).map((icon) => [icon.id, icon]),
    );
    const mode = this.context.mode();
    const views = [
      ...(repository.specialViewTypes ?? []),
      ...(this.context.extraSpecial?.()?.specialViewTypes ?? []),
    ]
      .map((viewType) => ({
        ...viewType,
        iconId:
          (viewType.id === 'gt-ore-processing' ? this.oreDiagramIndex?.iconId : undefined) ??
          viewType.iconId ??
          (viewType.serviceIconId ? serviceIcons.get(viewType.serviceIconId)?.goodsId : undefined),
        glyph: viewType.glyph ?? serviceIcons.get(viewType.serviceIconId ?? '')?.label.slice(0, 1),
      }))
      .filter((viewType) => viewType.id.length > 0)
      .filter(
        (viewType) =>
          isSpecialViewEnabled(viewType.id) ||
          (viewType.id === 'gt-ore-processing' &&
            (this.hasPackedOreScenes ||
              this.oreDiagramIndex?.datasetId === this.context.repository().datasetId)),
      )
      .filter(() => mode !== 'machineUsages')
      .filter((viewType) => {
        const count = this.specialCount(mode, viewType.id);
        return typeof count === 'number' && Number.isFinite(count) && count > 0;
      });
    // The unified registry orders all modern tabs together in tabs().
    return this.context.repository().neiRegistry.available
      ? views
      : views.sort(compareLegacySpecialViewTypes);
  }

  get specialTypeLabel(): string {
    const selected = this.specialTypes.find((viewType) => viewType.id === this.specialType);
    return selected ? specialLabel(selected) : 'special data';
  }

  specialProvider(viewType = this.specialType): SpecialRepository {
    const extra = this.context.extraSpecial?.();
    return extra?.specialViewTypes?.some((type) => type.id === viewType)
      ? extra
      : specialRepository(this.context.repository());
  }

  get visibleSpecialRecords(): SpecialRecord[] {
    const terms = this.specialFilter.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const filtered =
      terms.length === 0
        ? this.specialRecords
        : this.specialRecords.filter((record) => {
            const text = specialSearchText(record);
            return terms.every((term) => text.includes(term));
          });
    return filtered.slice(
      this.specialPage * this.specialPageSize,
      (this.specialPage + 1) * this.specialPageSize,
    );
  }

  get specialSearchTotal(): number {
    const terms = this.specialFilter.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return this.specialRecords.length;
    return this.specialRecords.filter((record) => {
      const text = specialSearchText(record);
      return terms.every((term) => text.includes(term));
    }).length;
  }

  get specialPageCount(): number {
    return Math.max(1, Math.ceil(this.specialSearchTotal / this.specialPageSize));
  }

  get specialSearchPending(): boolean {
    return this.specialQuery !== this.specialFilter;
  }

  get visibleRecipes(): Recipe[] {
    const recipeById = new Map(this.related.map((recipe) => [recipe.id, recipe]));
    return this.recipeSearchIds
      .map((id) => recipeById.get(id))
      .filter((recipe): recipe is Recipe => recipe !== undefined);
  }

  get recipeSearchTotal(): number {
    return this.recipeSearchTotalValue;
  }

  get recipePageCount(): number {
    return Math.max(1, Math.ceil(this.recipeSearchTotal / this.recipePageSize));
  }

  get recipeSearchPending(): boolean {
    return this.recipeDebouncePending || this.recipeWorkerPending;
  }

  get recipePreparing(): boolean {
    return this.context.active() && this.recipeWorkerMounted && !this.recipeSearchReady;
  }

  get modeLabel(): string {
    const mode = this.context.mode();
    return mode === 'machineUsages' ? 'machine usages' : mode;
  }

  get showingSpecial(): boolean {
    return (
      this.specialType.length > 0 &&
      this.specialTypes.some((viewType) => viewType.id === this.specialType)
    );
  }

  get showingGlobalSpecial(): boolean {
    return this.showingSpecial && this.specialScope === 'all';
  }

  private get hasPackedOreScenes(): boolean {
    return (
      this.context.repository().neiRegistry.handlerForSpecialView('gt-ore-processing')?.lookup ===
      'native'
    );
  }

  recipeCount(view: RecipeView): number | undefined {
    const selected = this.context.selected();
    return recipeViewCount(
      selected,
      view,
      this.loadedRecipeCounts[`${selected.id}:${view}`],
      (this.specialCount(view, 'gt-ore-processing') ?? 0) +
        (this.specialCount(view, 'quests') ?? 0),
    );
  }

  specialCount(view: RecipeView, viewType = this.specialType): number | undefined {
    if (!viewType) return undefined;
    const selected = this.context.selected();
    if (this.isSpecialCatalyst(view, viewType)) {
      const repo = this.context.repository();
      return (
        this.loadedSpecialCounts[`${repo.datasetId}:all:${view}:${viewType}`] ??
        repo.specialViewTypes?.find((type) => type.id === viewType)?.recordCount
      );
    }
    const loadedCount =
      this.loadedSpecialCounts[
        `${this.context.repository().datasetId}:${selected.id}:${view}:${viewType}`
      ];
    if (loadedCount !== undefined) return loadedCount;
    const extra = this.context.extraSpecial?.();
    if (extra?.specialViewTypes?.some((type) => type.id === viewType))
      return extra.countFor?.(selected.id, view, viewType) ?? 0;
    if (viewType === 'gt-ore-processing' && !this.hasPackedOreScenes)
      return oreDiagramMatches(this.oreDiagramIndex, selected, view).length;
    if (this.nativeTabCounts?.[viewType] !== undefined) return this.nativeTabCounts[viewType];
    const counts =
      view === 'recipes' ? selected.specialProductionCounts : selected.specialUsageCounts;
    if (counts) return counts[viewType] ?? 0;
    const declared = selected as CatalogEntry & {
      specialProductionCount?: number;
      specialUsageCount?: number;
      specialProductionLookupIds?: string[];
      specialUsageLookupIds?: string[];
    };
    const lookupIds =
      view === 'recipes'
        ? declared.specialProductionLookupIds
        : view === 'usages'
          ? declared.specialUsageLookupIds
          : undefined;
    if (lookupIds !== undefined) {
      return lookupIds.filter((lookupId) => specialLookupMatchesView(lookupId, viewType)).length;
    }
    const declaredCount =
      view === 'recipes'
        ? declared.specialProductionCount
        : view === 'usages'
          ? declared.specialUsageCount
          : undefined;
    return declaredCount;
  }

  setPage(nextPage: number) {
    this.recipePage = Math.max(0, Math.min(nextPage, this.recipePageCount - 1));
    requestAnimationFrame(() => {
      document.querySelector('.pane-toolbar, .recipe-list')?.scrollIntoView({
        block: 'start',
        behavior: 'smooth',
      });
    });
  }

  setSpecialPage(nextPage: number) {
    this.specialPage = Math.max(0, Math.min(nextPage, this.specialPageCount - 1));
    requestAnimationFrame(() => {
      document.querySelector('.pane-toolbar, .recipe-list')?.scrollIntoView({
        block: 'start',
        behavior: 'smooth',
      });
    });
  }

  private notifySpecialNavigation() {
    this.context.onSpecialNavigation?.(this.specialType, this.specialScope);
  }

  selectRecipeType(type: string) {
    this.tabChoiceContext = this.lastRecipeContextKey;
    const wasSpecial = this.showingSpecial;
    this.visibleSpecial = '';
    this.specialType = '';
    this.specialScope = 'item';
    this.type = type;
    this.recipePage = 0;
    this.specialPage = 0;
    this.specialQuery = '';
    this.specialFilter = '';
    if (wasSpecial) this.notifySpecialNavigation();
    if (wasSpecial) void this.refresh();
    else void this.loadCatalystTab();
  }

  /** The open catalyst tab's full size when its list was cut short. */
  get catalystListTotal(): number | undefined {
    if (this.showingSpecial || this.recipeLoading || this.loadedCatalyst !== this.type) return;
    const total = this.context.repository().handlerRecipeCount(this.type);
    return total > this.loadedCatalystCount ? total : undefined;
  }

  /**
   * NEI's getUsageAndCatalystHandler: for a catalyst, a handler's whole list
   * replaces the item's own usages in that handler. A crafting table opens
   * over 50,000 recipes, so only the open tab's list is kept.
   */
  private async loadCatalystTab() {
    const handlerId = this.type;
    const repository = this.context.repository();
    const catalysts = new Set(this.catalystHandlers.map((handler) => handler.id));
    if (!this.ownUsagesLoaded || !catalysts.has(handlerId) || this.loadedCatalyst === handlerId)
      return;
    this.recipeAbortController?.abort();
    const controller = new AbortController();
    this.recipeAbortController = controller;
    const request = ++this.recipeRequest;
    const own = this.allRecipes.filter((recipe) => !catalysts.has(recipeTabKey(recipe)));
    this.loadedCatalyst = '';
    this.loadedCatalystCount = 0;
    this.allRecipes = own;
    this.resetRecipeSearch();
    this.appendRecipeSearch(own);
    this.recipeError = '';
    this.recipeLoading = true;
    this.recipeLoadedShards = 0;
    this.recipeTotalShards = 0;
    try {
      const listed = await repository.recipesForHandler(
        handlerId,
        CATALYST_LIST_LIMIT,
        ({ loadedShards, totalShards, batch }) => {
          if (request !== this.recipeRequest) return;
          this.recipeLoadedShards = loadedShards;
          this.recipeTotalShards = totalShards;
          this.appendRecipes(batch);
        },
        controller.signal,
      );
      if (request !== this.recipeRequest) return;
      this.loadedCatalyst = handlerId;
      this.loadedCatalystCount = listed.length;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error('Unable to load recipes', error);
      if (request === this.recipeRequest)
        this.recipeError = error instanceof Error ? error.message : String(error);
    } finally {
      if (request === this.recipeRequest) this.recipeLoading = false;
    }
  }

  private appendRecipes(batch: Recipe[]) {
    if (batch.length === 0) return;
    this.allRecipes = [...this.allRecipes, ...batch].sort(
      (left, right) => (left.order ?? 0) - (right.order ?? 0),
    );
    this.appendRecipeSearch(batch);
  }

  selectSpecialType(type: string, chosen = true) {
    if (!this.specialTypes.some((viewType) => viewType.id === type)) return;
    if (chosen) this.tabChoiceContext = this.lastRecipeContextKey;
    this.openedAutomatically = !chosen;
    this.specialType = type;
    this.specialScope = 'item';
    this.type = '';
    this.specialPage = 0;
    this.specialQuery = '';
    this.specialFilter = '';
    this.notifySpecialNavigation();
    void this.refresh();
  }

  /** Quests load on their own. If they came last and nothing else lists the item, show them. */
  openLateQuests() {
    const { datasetId } = this.context.repository();
    const contextKey = `${datasetId}:${this.context.mode()}:${this.context.selected().id}`;
    if (this.lastRecipeContextKey !== contextKey || this.recipeLoading || this.recipeError) return;
    if (this.showingSpecial || this.type) return;
    const [first] = this.tabs;
    if (first?.kind === 'special') this.selectSpecialType(first.key, false);
  }

  enterSpecialGlobal() {
    if (!this.showingSpecial) return;
    this.specialScope = 'all';
    this.specialPage = 0;
    this.specialQuery = '';
    this.specialFilter = '';
    this.notifySpecialNavigation();
    void this.refresh();
  }

  returnToItemSpecial() {
    if (!this.showingSpecial) return;
    this.specialScope = 'item';
    this.specialPage = 0;
    this.specialQuery = '';
    this.specialFilter = '';
    this.notifySpecialNavigation();
    void this.refresh();
  }

  async refresh() {
    if (!(this.context.detailReady?.() ?? true)) {
      this.visibleSpecial = '';
      return;
    }
    const repository = this.context.repository();
    const selected = this.context.selected();
    const mode = this.context.mode();
    const contextKey = `${repository.datasetId}:${mode}:${selected.id}`;
    if (this.lastRecipeContextKey !== contextKey) this.nativeTabCounts = undefined;
    if (this.lastRecipeContextKey !== undefined && this.lastRecipeContextKey !== contextKey) {
      this.tabChoiceContext = undefined;
      this.openedAutomatically = false;
      this.specialType = '';
      this.specialScope = 'item';
      this.specialQuery = '';
      this.specialFilter = '';
      this.specialPage = 0;
    }
    this.lastRecipeContextKey = contextKey;
    this.recipeAbortController?.abort();
    this.specialAbortController?.abort();
    const controller = new AbortController();
    this.recipeAbortController = controller;
    const request = ++this.recipeRequest;
    const specialRequest = ++this.specialRequest;
    const entryId = selected.id;
    const view = mode;
    this.itemDataLoading = true;
    this.recipeLoading = true;
    this.recipeError = '';
    try {
      if (this.oreDiagramIndex?.datasetId !== repository.datasetId)
        this.oreDiagramIndex = undefined;
      const pendingIndex = loadOreDiagramIndex(repository.datasetId).catch(() => undefined);
      const entry = repository.entryFor(entryId, controller.signal);
      if (this.specialType === 'gt-ore-processing') {
        const [, index] = await Promise.all([entry, pendingIndex]);
        if (request === this.recipeRequest) this.oreDiagramIndex = index;
      } else {
        await entry;
        // Ordinary recipe chunks must not wait for an optional diagram index.
        void pendingIndex.then((index) => {
          if (request === this.recipeRequest) this.oreDiagramIndex = index;
        });
      }
      // Catalog counts include filled containers for fluids and only the
      // exact host stone for meteors. Recount the affected native views.
      const meteor = view === 'recipes' && meteorOreMaterial(entryId) !== undefined;
      if (
        (selected.kind === 'fluid' || meteor) &&
        repository.neiRegistry.available &&
        view !== 'machineUsages' &&
        !this.nativeTabCounts
      ) {
        const counts =
          view === 'recipes' ? selected.specialProductionCounts : selected.specialUsageCounts;
        const tabs = meteor
          ? ['meteor-ritual']
          : Object.keys(counts ?? {}).filter((key) => counts?.[key]);
        const exact = await Promise.all(
          tabs.map(async (key) => {
            const records = await repository.specialFor(
              entryId,
              view,
              key,
              undefined,
              controller.signal,
            );
            return [key, records.length] as const;
          }),
        );
        if (request === this.recipeRequest) this.nativeTabCounts = Object.fromEntries(exact);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (request === this.recipeRequest) {
        this.recipeError = error instanceof Error ? error.message : String(error);
        this.recipeLoading = false;
      }
      return;
    } finally {
      if (request === this.recipeRequest) this.itemDataLoading = false;
    }
    if (request !== this.recipeRequest) return;
    const specialType = this.specialTypes.some((viewType) => viewType.id === this.specialType)
      ? this.specialType
      : '';
    const specialScope: SpecialScope = specialType && this.specialScope === 'all' ? 'all' : 'item';
    const impression = JSON.stringify([
      repository.datasetId,
      entryId,
      view,
      specialType,
      specialScope,
    ]);
    if (impression !== this.visibleSpecial) this.visibleSpecial = '';
    this.specialType = specialType;
    this.specialScope = specialType ? specialScope : 'item';
    if (!specialType && this.context.specialType?.()) this.notifySpecialNavigation();
    this.specialRecords = [];
    if (!specialType) {
      this.allRecipes = [];
      if (this.tabChoiceContext !== contextKey) this.type = '';
    }
    this.recipeQuery = '';
    this.recipeFilter = '';
    this.recipePage = 0;
    this.loadedCatalyst = '';
    if (!specialType) {
      this.ownUsagesLoaded = false;
      this.resetRecipeSearch();
    }
    this.recipeError = '';
    this.specialError = '';
    this.recipeLoading = true;
    this.specialLoading = false;
    this.recipeLoadedShards = 0;
    this.recipeTotalShards = 0;
    this.specialLoadedShards = 0;
    this.specialTotalShards = 0;
    try {
      if (specialType) {
        this.recipeLoading = false;
        this.specialLoading = true;
        const specialController = new AbortController();
        this.specialAbortController = specialController;
        const loadAll = specialScope === 'all' || this.isSpecialCatalyst(view, specialType);
        const cacheEntryId = loadAll ? 'all' : entryId;
        const cacheKey = `${repository.datasetId}:${cacheEntryId}:${view}:${specialType}`;
        const specialRepo = this.specialProvider(specialType);
        const allLoader = specialRepo.specialForAll;
        const itemLoader = specialRepo.specialFor;
        const loader = loadAll ? allLoader : itemLoader;
        if (!loader) {
          this.specialRecords = [];
          this.loadedSpecialCounts = {
            ...this.loadedSpecialCounts,
            [cacheKey]: 0,
          };
        } else {
          const cached = this.specialCache.get(cacheKey);
          let loaded: SpecialRecord[];
          if (cached) {
            loaded = cached.records;
            this.specialTotalShards = cached.totalShards;
            this.specialLoadedShards = cached.totalShards;
          } else if (loadAll) {
            loaded = await (allLoader as NonNullable<typeof allLoader>).call(
              specialRepo,
              view,
              specialType,
              (progress) => this.applySpecialProgress(progress, specialRequest),
              specialController.signal,
            );
          } else {
            loaded = await (itemLoader as NonNullable<typeof itemLoader>).call(
              specialRepo,
              entryId,
              view,
              specialType,
              (progress) => this.applySpecialProgress(progress, specialRequest),
              specialController.signal,
            );
          }
          if (
            specialController.signal.aborted ||
            specialRequest !== this.specialRequest ||
            request !== this.recipeRequest
          )
            return;
          const ordered = [...loaded].sort(
            (left, right) =>
              (left.order ?? 0) - (right.order ?? 0) || left.id.localeCompare(right.id),
          );
          const totalShards = this.specialTotalShards;
          this.specialCache.set(cacheKey, { records: ordered, totalShards });
          this.specialRecords = ordered;
          this.loadedSpecialCounts = {
            ...this.loadedSpecialCounts,
            [cacheKey]: ordered.length,
          };
          this.specialTotalShards = Math.max(this.specialTotalShards, 1);
          this.specialLoadedShards = this.specialTotalShards;
          if (ordered.length && this.visibleSpecial !== impression) {
            this.visibleSpecial = impression;
            trackEvent('special_viewed', {
              special_type: specialType,
              scope: specialScope,
              automatic: this.openedAutomatically,
              view,
              item_name: this.context.selected().name,
              dataset_version: repository.gtnhVersion,
              record_count: ordered.length,
            });
          }
        }
        if (specialScope === 'item' && this.specialRecords.length === 0) {
          this.specialType = '';
          this.specialScope = 'item';
          this.notifySpecialNavigation();
          await this.refresh();
        }
        return;
      }
      const replaced = new Set(this.catalystHandlers.map((handler) => handler.id));
      const listed = [...replaced].reduce((sum, id) => sum + repository.handlerRecipeCount(id), 0);
      const ownUsage = (recipe: Recipe) => !replaced.has(recipeTabKey(recipe));
      const append = (batch: Recipe[]) => {
        if (batch.length === 0) return;
        this.appendRecipes(batch);
        this.loadedRecipeCounts = {
          ...this.loadedRecipeCounts,
          [`${entryId}:${view}`]: this.allRecipes.length + listed,
        };
        // Which tab comes first is known only once every recipe is in. Until then no tab is open,
        // so the page never lists one tab and then jumps to another. Picking a tab opens it.
        if (!this.type && !repository.neiRegistry.available)
          this.type = recipeTabKey(this.allRecipes[0]!);
      };
      const loaded = (
        await repository.recipesFor(
          entryId,
          view,
          ({ loadedShards, totalShards, batch }) => {
            if (request !== this.recipeRequest) return;
            this.recipeLoadedShards = loadedShards;
            this.recipeTotalShards = totalShards;
            append(batch.filter(ownUsage));
          },
          controller.signal,
          'nei',
        )
      ).filter(ownUsage);
      if (request === this.recipeRequest) {
        loaded.sort((left, right) => (left.order ?? 0) - (right.order ?? 0));
        this.allRecipes = loaded;
        this.ownUsagesLoaded = true;
        this.loadedRecipeCounts = {
          ...this.loadedRecipeCounts,
          [`${entryId}:${view}`]: loaded.length + listed,
        };
        if (!this.type && loaded[0]) this.type = recipeTabKey(loaded[0]);
        // GuiRecipe.openTargetRecipe opens tab 0 unless the user picked one.
        if (repository.neiRegistry.available && this.tabChoiceContext !== contextKey) {
          // A linked recipe filter means nothing on a special tab.
          const first = this.context.recipeFilter?.()
            ? (this.tabs.find((tab) => tab.kind === 'recipes') ?? this.tabs[0])
            : this.tabs[0];
          if (first?.kind === 'recipes') this.type = first.key;
          else if (first?.kind === 'special' && !this.context.specialType?.()) {
            this.selectSpecialType(first.key, false);
            return;
          }
        }
        if (loaded.length === 0 && replaced.size === 0) {
          // Special pages belong to the same Recipes/Usages direction. Wait
          // for the optional native index only when ordinary recipes are empty.
          const index = await loadOreDiagramIndex(repository.datasetId).catch(() => undefined);
          if (request !== this.recipeRequest) return;
          this.oreDiagramIndex = index;
          const firstSpecial = this.tabs.find((tab) => tab.kind === 'special');
          if (firstSpecial) this.selectSpecialType(firstSpecial.key, false);
        }
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error('Unable to load recipes', error);
      if (request === this.recipeRequest) {
        this.specialRecords = [];
        if (!specialType) {
          this.allRecipes = [];
          this.resetRecipeSearch();
        }
        if (specialType) this.specialError = error instanceof Error ? error.message : String(error);
        else this.recipeError = error instanceof Error ? error.message : String(error);
      }
    } finally {
      if (request === this.recipeRequest) {
        this.recipeLoading = false;
        this.specialLoading = false;
        if (!this.showingSpecial) void this.loadCatalystTab();
      }
    }
  }

  private applySpecialProgress(progress: SpecialLoadProgress, request: number) {
    if (request !== this.specialRequest) return;
    this.specialLoadedShards = progress.loadedShards;
    this.specialTotalShards = progress.totalShards;
    if (progress.batch.length === 0) return;
    const next = [...this.specialRecords, ...progress.batch].sort(
      (left, right) => (left.order ?? 0) - (right.order ?? 0) || left.id.localeCompare(right.id),
    );
    this.specialRecords = next;
  }

  private initializeRecipeSearch() {
    const generation = ++this.recipeSearchGeneration;
    this.recipeIndexRevision += 1;
    this.recipeSearchIds = [];
    this.recipeSearchTotalValue = 0;
    this.answeredQuery = undefined;
    this.recipeWorkerPending = false;
    this.recipeSearchReady = false;
    this.recipeCatalogDatasetId = this.context.repository().datasetId;
    this.recipeCatalogSent.clear();
    this.recipeSearchWorker?.postMessage({ type: 'init', generation });
    // Ingredient metadata is sent with the recipes that reference it. Indexing
    // the entire catalog must not delay the first recipe chunk.
    this.recipeSearchWorker?.postMessage({ type: 'finishCatalog', generation });
  }

  private resetRecipeSearch() {
    this.recipeSearchGeneration += 1;
    this.recipeIndexRevision += 1;
    this.recipeSearchIds = [];
    this.recipeSearchTotalValue = 0;
    this.answeredQuery = undefined;
    this.recipeWorkerPending = false;
    this.recipeSearchWorker?.postMessage({
      type: 'reset',
      generation: this.recipeSearchGeneration,
    });
  }

  private appendRecipeSearch(batch: Recipe[]) {
    if (batch.length === 0) return;
    const recipes = batch.map(toRecipeSearchRecord);
    const catalog = [];
    for (const recipe of recipes)
      for (const id of recipe.ingredientIds) {
        if (this.recipeCatalogSent.has(id)) continue;
        const entry = this.context.catalogEntry(id);
        if (entry) catalog.push(toRecipeSearchCatalogEntry(entry));
        this.recipeCatalogSent.add(id);
      }
    if (catalog.length)
      this.recipeSearchWorker?.postMessage({
        type: 'appendCatalog',
        generation: this.recipeSearchGeneration,
        catalog,
      });
    this.recipeSearchWorker?.postMessage({
      type: 'append',
      generation: this.recipeSearchGeneration,
      recipes,
    });
    this.recipeIndexRevision += 1;
  }

  private mountWorker(): () => void {
    const worker = new Worker(new URL('../../workers/recipeSearch.worker.ts', import.meta.url), {
      type: 'module',
    });
    this.recipeSearchWorker = worker;
    worker.onmessage = (
      event: MessageEvent<
        | { type: 'catalogReady'; generation: number }
        | {
            type: 'results';
            generation: number;
            id: number;
            total: number;
            ids: string[];
          }
      >,
    ) => {
      if (event.data.type === 'catalogReady') {
        if (event.data.generation === this.recipeSearchGeneration) {
          this.recipeSearchReady = true;
        }
        return;
      }
      if (
        event.data.type !== 'results' ||
        event.data.generation !== this.recipeSearchGeneration ||
        event.data.id !== this.recipeSearchRequest
      )
        return;
      this.recipeSearchIds = event.data.ids;
      this.recipeSearchTotalValue = event.data.total;
      this.answeredQuery = this.requestedQuery;
      this.recipeWorkerPending = false;
    };
    worker.onerror = (event) => {
      console.error('Recipe search worker failed', event);
      this.recipeSearchReady = false;
      this.recipeWorkerPending = false;
      this.recipeError = 'Recipe filtering could not start. Reload the page to retry.';
    };
    this.recipeWorkerMounted = true;
    return () => {
      worker.terminate();
      this.recipeSearchWorker = null;
      this.recipeCatalogDatasetId = '';
      this.recipeWorkerMounted = false;
      this.recipeSearchReady = false;
      this.recipeAbortController?.abort();
      this.recipeAbortController = null;
      this.specialAbortController?.abort();
      this.specialAbortController = null;
    };
  }
}
