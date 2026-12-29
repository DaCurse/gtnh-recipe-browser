import { untrack } from 'svelte';
import { trackEvent } from '../analytics';
import { loadFailure } from '../dataset/loadDiagnostics';
import type { DatasetRepository } from '../dataset/dataset';
import { matchesRecipeConstraints, type RecipeConstraints } from './recipeFinder';
import type { Recipe } from '../types';

export class RecipeFinderState {
  recipes = $state.raw<Recipe[]>([]);
  loading = $state(false);
  error = $state('');
  loaded = $state(0);
  total = $state(0);
  page = $state(0);
  machine = $state('');
  private revision = $state(0);
  private cached?: {
    repository: DatasetRepository;
    constraints: RecipeConstraints;
    recipes: Recipe[];
  };

  constructor(context: {
    repository: () => DatasetRepository;
    constraints: () => RecipeConstraints;
    enabled?: () => boolean;
    ingredientName?: (id: string) => string;
  }) {
    $effect(() => {
      const repository = context.repository();
      const constraints = context.constraints();
      const enabled = context.enabled?.() ?? true;
      void this.revision;
      const controller = new AbortController();
      untrack(() => {
        this.recipes = [];
        this.page = 0;
        this.machine = '';
        this.error = '';
        this.loaded = this.total = 0;
        this.loading = enabled && constraints.inputs.length + constraints.outputs.length > 0;
        if (!this.loading) return;
        const started = performance.now();
        const names = (ids: readonly string[]) =>
          ids
            .map((id) => context.ingredientName?.(id) ?? 'Unknown ingredient')
            .join(' + ')
            .slice(0, 500);
        const asked = {
          dataset_version: repository.gtnhVersion,
          input_names: names(constraints.inputs),
          output_names: names(constraints.outputs),
        };
        const report = (count: number, cached: boolean) =>
          trackEvent('recipe_search_completed', {
            ...asked,
            input_count: constraints.inputs.length,
            output_count: constraints.outputs.length,
            result_count: count,
            cached,
            duration_ms: Math.round(performance.now() - started),
          });
        const cached = this.cached;
        if (
          cached?.repository === repository &&
          cached.constraints.inputs.every((id) => constraints.inputs.includes(id)) &&
          cached.constraints.outputs.every((id) => constraints.outputs.includes(id))
        ) {
          this.recipes = cached.recipes.filter((recipe) =>
            matchesRecipeConstraints(recipe, constraints),
          );
          this.loading = false;
          report(this.recipes.length, true);
          return;
        }
        void repository
          .findRecipes(
            constraints,
            (progress) => {
              if (controller.signal.aborted) return;
              this.loaded = progress.loadedShards;
              this.total = progress.totalShards;
              if (progress.batch.length)
                this.recipes = [...this.recipes, ...progress.batch].sort(
                  (a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id),
                );
            },
            controller.signal,
          )
          .then((recipes) => {
            if (controller.signal.aborted) return;
            this.cached = { repository, constraints, recipes };
            this.recipes = recipes;
            this.loading = false;
            report(recipes.length, false);
          })
          .catch((error: unknown) => {
            if (controller.signal.aborted) return;
            trackEvent('finder_search_failed', {
              ...asked,
              mode: 'recipes',
              stage: 'search',
              ...loadFailure(error),
            });
            this.error = error instanceof Error ? error.message : String(error);
            this.loading = false;
          });
      });
      return () => controller.abort();
    });
  }

  retry() {
    this.revision += 1;
  }
}
