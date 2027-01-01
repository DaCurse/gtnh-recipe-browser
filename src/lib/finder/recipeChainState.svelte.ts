import { untrack } from 'svelte';
import { currentGuide, trackEvent } from '../analytics';
import { loadFailure } from '../dataset/loadDiagnostics';
import type { DatasetRepository } from '../dataset/dataset';
import type { RecipeConstraints } from './recipeFinder';
import type { ChainSource } from './chainSources';
import type { ChainMethod, ChainPath } from './recipeChain';
import type { ChainStart, ChainWay } from './chainSourceWays';
import type { Recipe } from '../types';

/** The methods of a wider search, added to those shown so that nothing moves. */
function joinMethods(
  routes: ReadonlyMap<string, number>,
  paths: ReadonlyArray<ChainPath | undefined>,
): ChainMethod[] {
  const joined: ChainMethod[] = [];
  const placed = new Map<number, ChainMethod>();
  for (const path of paths) {
    if (path?.status !== 'found') continue;
    const all = [path.steps, ...(path.alternatives ?? [])];
    // One search only tells apart what differs, though two machines may take the same.
    const shown = joined.slice();
    for (const method of path.methods ?? []) {
      const own = method.routes.map((index) => routes.get(JSON.stringify(all[index]))!);
      const known = own.find((index) => placed.has(index));
      let target =
        known === undefined
          ? shown.find(
              ({ through, machine }) => through === method.through && machine === method.machine,
            )
          : placed.get(known);
      if (!target) joined.push((target = { ...method, routes: [] }));
      for (const index of own)
        if (!placed.has(index)) {
          placed.set(index, target);
          target.routes.push(index);
        }
    }
  }
  return joined;
}

interface ChainContext {
  repository: () => DatasetRepository;
  constraints: () => RecipeConstraints;
  ingredientName: (id: string) => string;
}

export class RecipeChainState {
  ready = $state(false);
  loading = $state(true);
  error = $state('');
  paths = $state.raw<Array<ChainPath & { recipes: Recipe[]; routes: Array<Recipe[] | null> }>>([]);
  /** What the output can be made from, if the person named nothing that they have. */
  ways = $state.raw<ChainWay[]>([]);
  /** Where the output is found, if there is no need to make it. */
  found = $state.raw<ChainSource>();
  /**
   * The source that the routes begin with, if there are no inputs. An ore can be a source of several
   * ways, so its id alone doesn't say which one was picked.
   */
  source = $state.raw<ChainStart>();
  allowExtras = $state(true);
  maxDepth = $state(24);
  routeLoading = $state(false);
  expanding = $state(false);
  routeLimit = $state(10);
  private completedLimit = 10;
  private searchRevision = $state(0);
  private searchKey = '';
  private requestedMore = false;
  private searchStarted = 0;
  private guide = {};
  /** How long the first search had to wait for the recipes, until an event has told. */
  private loadedIn?: number;
  /** The person waits for the first search from a source since the sources were asked for. */
  private suggesting = false;
  private startPicked = false;
  private worker?: Worker;
  private request = 0;
  private resolveController?: AbortController;
  private revision = $state(0);
  private context: ChainContext;

  constructor(context: ChainContext) {
    this.context = context;
    $effect(() => {
      const repository = context.repository();
      void this.revision;
      const controller = new AbortController();
      const started = performance.now();
      const worker = new Worker(new URL('../../workers/recipeChain.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker = worker;
      untrack(() => {
        this.ready = false;
        this.loading = true;
        this.error = '';
        this.paths = [];
      });
      worker.onerror = () => {
        if (controller.signal.aborted) return;
        this.fail(new Error('The recipe chain worker could not run. Try again.'));
        this.routeLimit = this.completedLimit;
      };
      worker.onmessage = (event: MessageEvent) => {
        const message = event.data;
        if (controller.signal.aborted) return;
        if (message.type === 'ready') {
          this.loadedIn = Math.round(performance.now() - started);
          this.ready = true;
          return;
        }
        if (message.id !== undefined && message.id !== this.request) return;
        if (message.type === 'error') {
          this.fail(Object.assign(new Error(message.message), { name: message.name }));
          this.routeLimit = this.completedLimit;
          return;
        }
        if (message.type === 'sources') {
          this.ways = message.ways;
          this.found = message.found;
          this.source = this.ways[0]?.sources[0];
          if (this.source) return;
          this.loading = false;
          this.reportSearch([]);
          return;
        }
        if (message.type !== 'results') return;
        const id = this.request;
        const resolveController = new AbortController();
        this.resolveController = resolveController;
        const previous = this.expanding ? this.paths : [];
        void Promise.all(
          (message.paths as ChainPath[]).map(async (path) => {
            const old = previous.find((candidate) => candidate.targetId === path.targetId);
            const references = [
              ...(old?.status === 'found' ? [old.steps, ...(old.alternatives ?? [])] : []),
              ...(path.status === 'found' ? [path.steps, ...(path.alternatives ?? [])] : []),
            ];
            const unique = [
              ...new Map(references.map((route) => [JSON.stringify(route), route])).values(),
            ];
            const oldReferences = old ? [old.steps, ...(old.alternatives ?? [])] : [];
            const cache = new Map(
              oldReferences.map((route, index) => [JSON.stringify(route), old!.routes[index]]),
            );
            const first = unique[0] ?? [];
            const recipes =
              cache.get(JSON.stringify(first)) ??
              (await repository.chainRecipes(first, resolveController.signal));
            return {
              ...path,
              status: unique.length ? ('found' as const) : path.status,
              steps: first,
              alternatives: unique.slice(1),
              methods: joinMethods(
                new Map(unique.map((route, index) => [JSON.stringify(route), index])),
                [old, path],
              ),
              limited: path.limited || old?.limited,
              farFetched: path.farFetched ?? old?.farFetched,
              recipes,
              routes: [
                recipes,
                ...unique.slice(1).map((route) => cache.get(JSON.stringify(route)) ?? null),
              ],
            };
          }),
        )
          .then((paths) => {
            if (
              controller.signal.aborted ||
              resolveController.signal.aborted ||
              id !== this.request
            )
              return;
            this.reportSearch(paths);
            this.paths = paths;
            this.completedLimit = this.routeLimit;
            this.loading = false;
            this.expanding = false;
          })
          .catch((error: unknown) => {
            if (
              controller.signal.aborted ||
              resolveController.signal.aborted ||
              id !== this.request
            )
              return;
            this.fail(error);
          });
      };
      worker.postMessage({ type: 'init', ...repository.location });
      return () => {
        controller.abort();
        this.resolveController?.abort();
        worker.terminate();
        this.request++;
      };
    });
    $effect(() => {
      if (!this.ready) return;
      const { inputs, outputs, through } = context.constraints();
      const maxDepth = this.maxDepth;
      const output = outputs[0];
      untrack(() => {
        this.ways = [];
        this.found = undefined;
        this.source = undefined;
        if (inputs.length || !output) return;
        this.resolveController?.abort();
        this.request++;
        this.searchStarted = performance.now();
        this.guide = currentGuide();
        this.suggesting = true;
        this.startPicked = false;
        this.paths = [];
        this.error = '';
        this.loading = true;
        this.worker?.postMessage({
          type: 'sources',
          id: this.request,
          output,
          maxDepth,
          through,
        });
      });
    });
    $effect(() => {
      if (!this.ready) return;
      const { inputs, outputs, through } = context.constraints();
      const source = inputs.length ? undefined : this.source;
      const starts = source ? [source.id] : [...inputs];
      if (!starts.length) return;
      const maxDepth = this.maxDepth,
        // Without other ingredients, there is no choice of a way.
        allowExtras = this.allowExtras || !!through;
      void this.searchRevision;
      untrack(() => {
        const key = JSON.stringify([
          context.repository().datasetId,
          starts,
          source?.line.steps,
          source?.first,
          [...outputs],
          maxDepth,
          allowExtras,
          through,
        ]);
        const keepResults = this.requestedMore && key === this.searchKey && this.paths.length > 0;
        if (key !== this.searchKey) {
          this.routeLimit = 10;
          this.completedLimit = 10;
        }
        this.searchKey = key;
        this.requestedMore = false;
        this.expanding = keepResults;
        this.resolveController?.abort();
        this.request++;
        if (!this.suggesting || inputs.length) {
          this.searchStarted = performance.now();
          this.guide = currentGuide();
        }
        this.suggesting = false;
        if (!keepResults) this.paths = [];
        this.error = '';
        this.loading = true;
        this.routeLoading = false;
        try {
          this.worker?.postMessage({
            type: 'search',
            id: this.request,
            inputs: starts,
            outputs: [...outputs],
            maxDepth,
            allowExtras,
            through,
            routeLimit: this.routeLimit,
            line: source?.line,
            first: source?.first,
          });
        } catch (error) {
          this.fail(error);
        }
      });
      // The worker drops what it is doing for the next request, which can be sent before this runs.
      return () => this.resolveController?.abort();
    });
  }
  startWith(source: ChainStart, list: 'ways' | 'sources') {
    if (source === this.source) return;
    this.source = source;
    this.startPicked = true;
    trackEvent('chain_source_selected', { ...this.asked, ...this.started, list });
  }
  /** What the person asked for, as events tell it. */
  private get asked() {
    const { inputs, outputs, through } = this.context.constraints();
    const names = (ids: readonly string[]) =>
      ids.map(this.context.ingredientName).join(' + ').slice(0, 500);
    return {
      dataset_version: this.context.repository().gtnhVersion,
      input_names: names(inputs),
      output_names: names(outputs),
      ...(through && { through_name: names([through]) }),
    };
  }
  /** Where the routes start if the person has nothing, as events tell it. */
  private get started() {
    const { source } = this;
    const way = this.ways.findIndex(({ sources }) => sources.includes(source!));
    if (!source || way < 0) return {};
    const { sources, from, machine, maker: gives, collector } = this.ways[way]!;
    const type = gives ?? machine;
    const maker = collector
      ? this.context.ingredientName(collector)
      : type && this.context.repository().machineOf(type)?.name;
    return {
      start_name: this.context.ingredientName(source.id),
      start_picked: this.startPicked,
      way_number: way + 1,
      way_count: this.ways.length,
      ...(from && { way_name: this.context.ingredientName(from) }),
      ...(maker && { way_machine: maker }),
      source_number: sources.indexOf(source) + 1,
      source_count: sources.length,
    };
  }
  private reportSearch(paths: ReadonlyArray<ChainPath & { routes: unknown[] }>) {
    const { inputs, through } = this.context.constraints();
    const found = paths.filter(({ status }) => status === 'found');
    const count = (of: (path: (typeof found)[number]) => number) =>
      found.reduce((sum, path) => sum + of(path), 0);
    trackEvent('chain_search_completed', {
      ...this.guide,
      ...this.asked,
      ...this.started,
      input_count: inputs.length,
      target_count: paths.length,
      found_count: found.length,
      route_count: count(({ routes }) => routes.length),
      method_count: count(({ methods }) => methods?.length || 1),
      step_count: found[0]?.steps.length ?? 0,
      far_fetched: found.some(({ farFetched }) => farFetched),
      ...(!inputs.length && { found_in_world: !!this.found }),
      limited: paths.some(
        ({ limited, status }) => limited || status === 'search-limit' || status === 'proof-limit',
      ),
      max_depth: this.maxDepth,
      allow_extras: this.allowExtras || !!through,
      expanded: this.expanding,
      duration_ms: Math.round(performance.now() - this.searchStarted),
      ...(this.loadedIn !== undefined && { load_ms: this.loadedIn }),
    });
    this.loadedIn = undefined;
  }
  /** The person goes on to the routes to or through something that a route also needs. */
  reportFollow(id: string, button: 'routes' | 'through') {
    trackEvent('chain_ingredient_followed', {
      ...this.asked,
      ingredient_name: this.context.ingredientName(id),
      button,
    });
  }
  reportSwitch(step: number, from: string, to: string) {
    trackEvent('chain_machine_switched', {
      ...this.asked,
      step_number: step,
      previous_machine: from,
      machine: to,
    });
  }
  private fail(error: unknown) {
    this.reportFailure(
      error,
      !this.ready
        ? 'load'
        : this.ways.length || this.context.constraints().inputs.length
          ? 'search'
          : 'sources',
    );
    this.error = error instanceof Error ? error.message : String(error);
    this.loading = false;
    this.expanding = false;
  }
  /** What didn't work, for the parts of the page that can fail on their own too. */
  reportFailure(error: unknown, stage: 'load' | 'sources' | 'search' | 'route' | 'machine') {
    trackEvent('finder_search_failed', {
      ...this.asked,
      mode: 'chain',
      stage,
      ...loadFailure(error),
    });
  }
  searchMore() {
    if (this.loading || this.completedLimit >= 50) return;
    this.routeLimit = this.completedLimit < 25 ? 25 : 50;
    trackEvent('chain_more_requested', {
      requested_routes: this.routeLimit,
      method_count: this.paths[0]?.methods?.length ?? 0,
    });
    this.requestedMore = true;
    this.searchRevision += 1;
  }
  cancelMore() {
    if (!this.expanding) return;
    trackEvent('chain_more_stopped', {
      duration_ms: Math.round(performance.now() - this.searchStarted),
    });
    this.request++;
    this.worker?.postMessage({ type: 'cancel' });
    this.resolveController?.abort();
    this.resolveController = new AbortController();
    this.loading = false;
    this.expanding = false;
    this.routeLoading = false;
    this.routeLimit = this.completedLimit;
  }
  async loadRoute(
    repository: DatasetRepository,
    targetId: string,
    index: number,
    picked: 'route' | 'variation',
  ): Promise<boolean> {
    const path = this.paths.find((path) => path.targetId === targetId);
    if (!path) return false;
    const viewed = (cached: boolean) => {
      const methods = path.methods ?? [];
      const number = methods.findIndex(({ routes }) => routes.includes(index));
      const method = methods[number];
      const machine = method?.machine && repository.machineOf(method.machine)?.name;
      trackEvent('chain_route_viewed', {
        ...this.asked,
        route_number: index + 1,
        picked,
        ...(method && {
          method_name: this.context.ingredientName(method.through),
          ...(machine && { method_machine: machine }),
          method_number: number + 1,
          method_count: methods.length,
          variation_number: method.routes.indexOf(index) + 1,
          variation_count: method.routes.length,
        }),
        cached,
      });
    };
    if (path.routes[index]) {
      viewed(true);
      return true;
    }
    const references = [path.steps, ...(path.alternatives ?? [])][index];
    if (!references) return false;
    const request = this.request,
      controller = this.resolveController;
    this.routeLoading = true;
    try {
      const recipes = await repository.chainRecipes(references, controller?.signal);
      if (request !== this.request || controller?.signal.aborted) return false;
      this.paths = this.paths.map((current) =>
        current !== path
          ? current
          : {
              ...current,
              routes: current.routes.map((route, routeIndex) =>
                routeIndex === index ? recipes : route,
              ),
            },
      );
      viewed(false);
      return true;
    } catch (error) {
      if (request === this.request && !controller?.signal.aborted) {
        this.reportFailure(error, 'route');
        this.error = error instanceof Error ? error.message : String(error);
      }
      return false;
    } finally {
      if (request === this.request) this.routeLoading = false;
    }
  }
  retry() {
    this.revision += 1;
  }
}
