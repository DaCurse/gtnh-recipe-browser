import type { RecipeConstraints } from '../finder/recipeFinder';
import type { RecipeView, SpecialScope } from '../types';

export interface SpecialNavigation {
  specialType: string;
  specialScope: SpecialScope;
}

export function catalogSearchFromUrl(currentUrl: string | URL | URLSearchParams): string {
  const params =
    currentUrl instanceof URLSearchParams ? currentUrl : new URL(currentUrl).searchParams;
  return params.get('search') ?? '';
}

export function catalogSearchUrl(currentUrl: string | URL, query: string): URL {
  const url = new URL(currentUrl);
  const normalizedQuery = query.trim();
  if (normalizedQuery) url.searchParams.set('search', normalizedQuery);
  else url.searchParams.delete('search');
  return url;
}

export function recipeFilterFromUrl(currentUrl: string | URL | URLSearchParams): string {
  const params =
    currentUrl instanceof URLSearchParams ? currentUrl : new URL(currentUrl).searchParams;
  return params.get('recipe-filter') ?? '';
}

export function recipeFilterUrl(currentUrl: string | URL, query: string): URL {
  const url = new URL(currentUrl);
  const normalizedQuery = query.trim();
  if (normalizedQuery) url.searchParams.set('recipe-filter', normalizedQuery);
  else url.searchParams.delete('recipe-filter');
  return url;
}

export function itemListUrl(currentUrl: string | URL): URL {
  const url = new URL(currentUrl);
  for (const key of ['quest', 'chapter', 'quest-version', 'quest-search'])
    url.searchParams.delete(key);
  url.searchParams.delete('page');
  url.searchParams.delete('finder-mode');
  url.searchParams.delete('input');
  url.searchParams.delete('output');
  url.searchParams.delete('through');
  url.searchParams.delete('item');
  url.searchParams.delete('view');
  url.searchParams.delete('special');
  url.searchParams.delete('special-scope');
  url.searchParams.delete('recipe-filter');
  return url;
}

/** Older links open what a machine runs as `machine-usages`. Usages include it now. */
export function recipeViewFromUrl(value: string | null): RecipeView {
  return value === 'usages' || value === 'machine-usages' ? 'usages' : 'recipes';
}

function specialTypeFromUrl(value: string | null): string {
  return value?.trim() ?? '';
}

function specialTypeUrlValue(value: string): string {
  return value.trim();
}

function specialScopeFromUrl(value: string | null): SpecialScope {
  return value === 'all' ? 'all' : 'item';
}

function specialScopeUrlValue(value: SpecialScope): string | undefined {
  return value === 'all' ? 'all' : undefined;
}

export function specialNavigationFromUrl(
  currentUrl: string | URL | URLSearchParams,
): SpecialNavigation {
  const params =
    currentUrl instanceof URLSearchParams ? currentUrl : new URL(currentUrl).searchParams;
  const specialType = specialTypeFromUrl(params.get('special'));
  return {
    specialType,
    specialScope: specialType ? specialScopeFromUrl(params.get('special-scope')) : 'item',
  };
}

export function specialNavigationUrl(
  currentUrl: string | URL,
  specialType: string,
  specialScope: SpecialScope = 'item',
): URL {
  const url = new URL(currentUrl);
  const normalizedType = specialTypeUrlValue(specialType);
  if (!normalizedType) {
    url.searchParams.delete('special');
    url.searchParams.delete('special-scope');
    return url;
  }
  url.searchParams.set('special', normalizedType);
  const scope = specialScopeUrlValue(specialScope);
  if (scope) url.searchParams.set('special-scope', scope);
  else url.searchParams.delete('special-scope');
  return url;
}

export function finderFromUrl(
  currentUrl: string | URL | URLSearchParams,
): RecipeConstraints | null {
  const params =
    currentUrl instanceof URLSearchParams ? currentUrl : new URL(currentUrl).searchParams;
  if (params.get('page') !== 'finder') return null;
  const through = params.get('finder-mode') === 'chain' && params.get('through');
  return {
    inputs: [...new Set(params.getAll('input').filter(Boolean))],
    outputs: [...new Set(params.getAll('output').filter(Boolean))],
    ...(through ? { through } : {}),
  };
}

export function finderUrl(
  currentUrl: string | URL,
  constraints: RecipeConstraints,
  mode: 'recipes' | 'chain' = 'recipes',
): URL {
  const url = itemListUrl(currentUrl);
  url.searchParams.set('page', 'finder');
  if (mode === 'chain') {
    url.searchParams.set('finder-mode', 'chain');
    if (constraints.through) url.searchParams.set('through', constraints.through);
  }
  for (const id of new Set(constraints.inputs)) url.searchParams.append('input', id);
  for (const id of new Set(constraints.outputs)) url.searchParams.append('output', id);
  return url;
}

export type Screen = 'landing' | 'quests' | 'finder' | 'item' | 'catalog';

/** Everything an address says about what to show. */
export interface Route {
  screen: Screen;
  item: string;
  view: RecipeView;
  specialType: string;
  specialScope: SpecialScope;
  recipeFilter: string;
  search: string;
  finderMode: 'recipes' | 'chain';
  constraints: RecipeConstraints;
}

export function routeFromUrl(currentUrl: string | URL | URLSearchParams): Route {
  const params =
    currentUrl instanceof URLSearchParams ? currentUrl : new URL(currentUrl).searchParams;
  const page = params.get('page');
  const constraints = finderFromUrl(params);
  const item = params.get('item') ?? '';
  const screen =
    page === 'quests'
      ? 'quests'
      : constraints
        ? 'finder'
        : item
          ? 'item'
          : page || params.has('search')
            ? 'catalog'
            : 'landing';
  const special =
    screen === 'item'
      ? specialNavigationFromUrl(params)
      : ({ specialType: '', specialScope: 'item' } as const);
  return {
    screen,
    item: screen === 'item' ? item : '',
    view: recipeViewFromUrl(params.get('view')),
    ...special,
    recipeFilter: screen === 'item' ? recipeFilterFromUrl(params) : '',
    search: catalogSearchFromUrl(params),
    finderMode: params.get('finder-mode') === 'chain' ? 'chain' : 'recipes',
    constraints: constraints ?? { inputs: [], outputs: [] },
  };
}
