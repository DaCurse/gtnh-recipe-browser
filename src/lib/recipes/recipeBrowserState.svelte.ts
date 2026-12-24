import { trackEvent } from '../analytics';
import { classifyDatasetLoadError, datasetLoadErrorName } from '../dataset/loadDiagnostics';
import { meteorOreMaterial } from '../special/specialMatching';
import { onMount, untrack } from 'svelte';
import { recipeViewCount } from './recipeCounts';
import { oreSceneBounds, type OreScene } from '../special/oreDiagram';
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
import type { DatasetRepository, MachineList } from '../dataset/dataset';
import type { CatalogEntry, Recipe, RecipeView, SpecialScope } from '../types';
import { isMultiblockView } from '../multiblocks/repository';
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
  /** The tab lists everything the machine runs. */
  catalyst?: boolean;
}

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
  /** Data that comes apart from the dataset: quests and multiblocks. */
  extraSpecial?: () => readonly SpecialRepository[];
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
    // The game shows one multiblock per page, and each needs a 3D view.
    if (isMultiblockView(this.specialType)) return 1;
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
  /** The tab whose machine list is in allRecipes. */
  private loadedList = '';
  /** The page (`contextKey`) whose own recipes are all in allRecipes. */
  private loadedPage = $state('');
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

  private get contextKey(): string {
    const { datasetId } = this.context.repository();
    return `${datasetId}:${this.context.mode()}:${this.context.selected().id}`;
  }

  private get ownUsagesLoaded(): boolean {
    return this.loadedPage === this.contextKey;
  }

  /** Every tab of the page is there, although an open list can still be growing. */
  get tabsLoaded(): boolean {
    if (this.itemDataLoading) return false;
    return this.showingSpecial ? !this.specialLoading : this.ownUsagesLoaded;
  }

  /** What the item runs as a machine. These lists replace its own usages in the same tab. */
  private get machineLists(): MachineList[] {
    return this.context.mode() === 'usages'
      ? this.context.repository().machineLists(this.context.selected())
      : [];
  }

  /** The recipes that are not in a machine list. */
  private get ownRecipes(): Recipe[] {
    const listed = new Set(this.machineLists.map(({ key }) => key));
    return this.allRecipes.filter((recipe) => !listed.has(recipeTabKey(recipe)));
  }

  /** How many recipes all tabs have together. */
  get recipeTotal(): number {
    return this.machineLists.reduce((total, { count }) => total + count, this.ownRecipes.length);
  }

  /** The recipes of all tabs, including machine lists that no tab has opened yet. */
  async everyRecipe(): Promise<Recipe[]> {
    const repository = this.context.repository();
    const { id } = this.context.selected();
    const recipes = [this.ownRecipes];
    for (const list of this.machineLists) recipes.push(await repository.recipesInList(list, id));
    return recipes.flat();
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
   * direction, then app-only views. Without one: what the machine runs, recipe
   * types in load order, then special views (legacy-tab-order).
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
    // A machine's list loads when its tab opens, but NEI shows the tab at once.
    const lists = new Map(
      (this.ownUsagesLoaded ? this.machineLists : []).map((list) => [list.key, list]),
    );
    if (!registry.available)
      return [
        ...[...lists.values()].map(({ key, iconId, count }): BrowserTab => {
          return { kind: 'recipes', key, label: key, count, iconId, catalyst: true };
        }),
        ...[...recipeCounts.keys()].filter((key) => !lists.has(key)).map(legacyRecipeTab),
        ...specialTypes.map(specialTab),
      ];
    for (const { key, count } of lists.values()) recipeCounts.set(key, count);
    const specialByHandler = new Map<string, SpecialViewType>();
    const appOnly: BrowserTab[] = [];
    for (const viewType of specialTypes) {
      const handler = registry.handlerForSpecialView(viewType.id);
      if (handler) specialByHandler.set(handler.id, viewType);
      else appOnly.push({ ...specialTab(viewType), appOnly: true });
    }
    const ordered = registry.tabs(mode, [
      ...[...recipeCounts].map(([key, count]) => ({ key, count, catalyst: lists.has(key) })),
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
          return !shown.has(key) && (!handler || (mode === 'usages' && handler.recipesOnly));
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
    const extra = (this.context.extraSpecial?.() ?? []).flatMap(
      ({ specialViewTypes }) => specialViewTypes ?? [],
    );
    const replaced = new Set(extra.map(({ id }) => id));
    const views = [
      ...(repository.specialViewTypes ?? []).filter(({ id }) => !replaced.has(id)),
      ...extra,
    ]
      .map((viewType) => ({
        ...viewType,
        iconId:
          viewType.iconId ??
          (viewType.serviceIconId ? serviceIcons.get(viewType.serviceIconId)?.goodsId : undefined),
        glyph: viewType.glyph ?? serviceIcons.get(viewType.serviceIconId ?? '')?.label.slice(0, 1),
      }))
      .filter((viewType) => viewType.id.length > 0)
      .filter(
        (viewType) =>
          isSpecialViewEnabled(viewType.id) ||
          (viewType.id === 'gt-ore-processing' && this.hasPackedOreScenes),
      )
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
    return this.extraProvider(viewType) ?? specialRepository(this.context.repository());
  }

  private extraProvider(viewType: string): SpecialRepository | undefined {
    return this.context
      .extraSpecial?.()
      .find(({ specialViewTypes }) => specialViewTypes?.some(({ id }) => id === viewType));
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
    const listed = view === 'usages' ? this.context.repository().machineLists(selected) : [];
    return recipeViewCount(
      selected,
      view,
      this.loadedRecipeCounts[`${selected.id}:${view}`],
      listed.reduce((total, { count }) => total + count, 0) +
        (this.specialCount(view, 'gt-ore-processing') ?? 0) +
        (this.context.extraSpecial?.() ?? [])
          .flatMap(({ specialViewTypes }) => specialViewTypes ?? [])
          .reduce((total, { id }) => total + (this.specialCount(view, id) ?? 0), 0),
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
    const extra = this.extraProvider(viewType);
    if (extra) return extra.countFor?.(selected.id, view, viewType) ?? 0;
    if (viewType === 'gt-ore-processing' && !this.hasPackedOreScenes) return 0;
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
    else void this.loadMachineList();
  }

  /**
   * A crafting table opens over 50,000 recipes, so only the open tab's list is kept.
   */
  private async loadMachineList() {
    const list = this.machineLists.find(({ key }) => key === this.type);
    if (!this.ownUsagesLoaded || !list || this.loadedList === list.key) return;
    this.recipeAbortController?.abort();
    const controller = new AbortController();
    this.recipeAbortController = controller;
    const request = ++this.recipeRequest;
    const own = this.ownRecipes;
    this.loadedList = '';
    this.allRecipes = own;
    this.resetRecipeSearch();
    this.appendRecipeSearch(own);
    this.recipeError = '';
    this.recipeLoading = true;
    this.recipeLoadedShards = 0;
    this.recipeTotalShards = 0;
    try {
      await this.context.repository().recipesInList(
        list,
        this.context.selected().id,
        ({ loadedShards, totalShards, batch }) => {
          if (request !== this.recipeRequest) return;
          this.recipeLoadedShards = loadedShards;
          this.recipeTotalShards = totalShards;
          this.appendRecipes(batch);
        },
        controller.signal,
      );
      if (request === this.recipeRequest) this.loadedList = list.key;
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

  /** Extra data loads on its own. If it came last and nothing else lists the item, show it. */
  openLateSpecial() {
    if (this.lastRecipeContextKey !== this.contextKey || this.recipeLoading || this.recipeError)
      return;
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
    const { contextKey } = this;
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
      await repository.entryFor(entryId, controller.signal);
      // Catalog counts include filled containers for fluids and only the
      // exact host stone for meteors. Recount the affected native views.
      const meteor = view === 'recipes' && meteorOreMaterial(entryId) !== undefined;
      if (
        (selected.kind === 'fluid' || meteor) &&
        repository.neiRegistry.available &&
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
    this.loadedList = '';
    if (!specialType) {
      this.loadedPage = '';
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
      const replaced = new Set(this.machineLists.map(({ key }) => key));
      const opensFirstTab = repository.neiRegistry.available || replaced.size > 0;
      const ownUsage = (recipe: Recipe) => !replaced.has(recipeTabKey(recipe));
      const append = (batch: Recipe[]) => {
        if (batch.length === 0) return;
        this.appendRecipes(batch);
        this.loadedRecipeCounts = {
          ...this.loadedRecipeCounts,
          [`${entryId}:${view}`]: this.allRecipes.length,
        };
        // Which tab comes first is known only once every recipe is in. Until then no tab is open,
        // so the page never lists one tab and then jumps to another. Picking a tab opens it.
        if (!this.type && !opensFirstTab) this.type = recipeTabKey(this.allRecipes[0]!);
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
        this.loadedPage = contextKey;
        this.loadedRecipeCounts = {
          ...this.loadedRecipeCounts,
          [`${entryId}:${view}`]: loaded.length,
        };
        if (!this.type && loaded[0]) this.type = recipeTabKey(loaded[0]);
        // GuiRecipe.openTargetRecipe opens tab 0 unless the user picked one.
        if (opensFirstTab && this.tabChoiceContext !== contextKey) {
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
          const firstSpecial = this.tabs.find((tab) => tab.kind === 'special');
          if (firstSpecial) this.selectSpecialType(firstSpecial.key, false);
        }
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error('Unable to load recipes', error);
      if (request === this.recipeRequest) {
        trackEvent('recipes_load_failed', {
          view,
          ...(specialType && { special_type: specialType }),
          dataset_version: repository.gtnhVersion,
          failure: classifyDatasetLoadError(error, navigator.onLine !== false),
          error_name: datasetLoadErrorName(error),
        });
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
        // A closed page has no version to load from anymore.
        if (!controller.signal.aborted && !this.showingSpecial) void this.loadMachineList();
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
