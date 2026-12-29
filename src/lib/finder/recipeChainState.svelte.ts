import { untrack } from 'svelte';
import { trackEvent } from '../analytics';
import type { DatasetRepository } from '../dataset/dataset';
import type { RecipeConstraints } from './recipeFinder';
import type { ChainSource } from './chainSources';
import type { ChainMethod, ChainPath } from './recipeChain';
import type { ChainStart, ChainWay } from './recipeChainSources';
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
    for (const method of path.methods ?? []) {
      const own = method.routes.map((index) => routes.get(JSON.stringify(all[index]))!);
      const known = own.find((index) => placed.has(index));
      let target =
        known === undefined
          ? joined.find(({ through }) => through && through === method.through)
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

export class RecipeChainState {
  ready = $state(false);
  loading = $state(true);
  error = $state('');
  paths = $state.raw<Array<ChainPath & { recipes: Recipe[]; routes: Array<Recipe[] | null> }>>([]);
  /** What the output can be made from, if the person named nothing that they have. */
  ways = $state.raw<ChainWay[]>([]);
  /** Where the output is found, if there is no need to make it. */
  found = $state.raw<ChainSource>();
  /** The one of the sources that the routes start with. */
  start = $state('');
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
  private worker?: Worker;
  private request = 0;
  private resolveController?: AbortController;
  private revision = $state(0);

  constructor(context: {
    repository: () => DatasetRepository;
    constraints: () => RecipeConstraints;
    ingredientName?: (id: string) => string;
  }) {
    $effect(() => {
      const repository = context.repository();
      void this.revision;
      const controller = new AbortController();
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
        this.error = 'The recipe chain worker could not run. Try again.';
        this.loading = false;
        this.expanding = false;
        this.routeLimit = this.completedLimit;
      };
      worker.onmessage = (event: MessageEvent) => {
        const message = event.data;
        if (controller.signal.aborted) return;
        if (message.type === 'ready') {
          this.ready = true;
          return;
        }
        if (message.id !== undefined && message.id !== this.request) return;
        if (message.type === 'error') {
          this.error = message.message;
          this.loading = false;
          this.expanding = false;
          this.routeLimit = this.completedLimit;
          return;
        }
        if (message.type === 'sources') {
          this.ways = message.ways;
          this.found = message.found;
          this.start = this.ways[0]?.sources[0]?.id ?? '';
          if (!this.start) this.loading = false;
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
            trackEvent('chain_search_completed', {
              dataset_version: repository.gtnhVersion,
              target_count: paths.length,
              input_names: context
                .constraints()
                .inputs.map((id) => context.ingredientName?.(id) ?? 'Unknown ingredient')
                .join(' + ')
                .slice(0, 500),
              output_names: context
                .constraints()
                .outputs.map((id) => context.ingredientName?.(id) ?? 'Unknown ingredient')
                .join(' + ')
                .slice(0, 500),
              route_count: paths.reduce(
                (count, path) => count + (path.status === 'found' ? path.routes.length : 0),
                0,
              ),
              limited: paths.some(
                (path) =>
                  path.limited || path.status === 'search-limit' || path.status === 'proof-limit',
              ),
              max_depth: this.maxDepth,
              allow_extras: this.allowExtras,
              expanded: this.expanding,
              duration_ms: Math.round(performance.now() - this.searchStarted),
            });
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
            this.error = error instanceof Error ? error.message : String(error);
            this.loading = false;
            this.expanding = false;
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
        this.start = '';
        if (inputs.length || !output) return;
        this.resolveController?.abort();
        this.request++;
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
      const starts = inputs.length ? [...inputs] : this.start ? [this.start] : [];
      if (!starts.length) return;
      const maxDepth = this.maxDepth,
        // Without other ingredients, there is no choice of a way.
        allowExtras = this.allowExtras || !!through;
      void this.searchRevision;
      untrack(() => {
        const key = JSON.stringify([
          context.repository().datasetId,
          starts,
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
        this.searchStarted = performance.now();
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
            line: inputs.length ? undefined : this.source?.line,
          });
        } catch (error) {
          this.error = error instanceof Error ? error.message : String(error);
          this.loading = false;
        }
      });
      // The worker drops what it is doing for the next request, which can be sent before this runs.
      return () => this.resolveController?.abort();
    });
  }
  /** The source that the routes begin with, if there are no inputs. */
  get source(): ChainStart | undefined {
    return this.ways.flatMap(({ sources }) => sources).find(({ id }) => id === this.start);
  }
  startWith(source: string) {
    this.start = source;
  }
  searchMore() {
    if (this.loading || this.completedLimit >= 50) return;
    this.routeLimit = this.completedLimit < 25 ? 25 : 50;
    trackEvent('chain_more_requested', { requested_routes: this.routeLimit });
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
  ): Promise<boolean> {
    const path = this.paths.find((path) => path.targetId === targetId);
    if (!path) return false;
    if (path.routes[index]) {
      trackEvent('chain_route_viewed', { route_number: index + 1, cached: true });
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
      trackEvent('chain_route_viewed', { route_number: index + 1, cached: false });
      return true;
    } catch (error) {
      if (request === this.request && !controller?.signal.aborted)
        this.error = error instanceof Error ? error.message : String(error);
      return false;
    } finally {
      if (request === this.request) this.routeLoading = false;
    }
  }
  retry() {
    this.revision += 1;
  }
}
