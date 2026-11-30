import { yieldToWorkerMessages } from './yieldToWorkerMessages';
import {
  buildRecipeSearchDocument,
  matchesRecipeSearch,
  recipeSearchTerms,
  type RecipeSearchCatalogEntry,
  type RecipeSearchDocument,
  type RecipeSearchRecord,
} from '../lib/recipes/recipeSearch';

type WorkerRequest =
  | { type: 'init'; generation: number }
  | { type: 'appendCatalog'; generation: number; catalog: RecipeSearchCatalogEntry[] }
  | { type: 'finishCatalog'; generation: number }
  | { type: 'reset'; generation: number }
  | { type: 'append'; generation: number; recipes: RecipeSearchRecord[] }
  | {
      type: 'search';
      generation: number;
      id: number;
      query: string;
      recipeType: string;
      offset: number;
      limit: number;
    };

let generation = 0;
let catalog = new Map<string, RecipeSearchCatalogEntry>();
let documentsById = new Map<string, RecipeSearchDocument>();
let recordsById = new Map<string, RecipeSearchRecord>();
const recordsByType = new Map<string, Map<string, RecipeSearchRecord>>();
const sortedByType = new Map<string, RecipeSearchRecord[]>();
let searchToken = 0;

function sortedRecords(type: string): readonly RecipeSearchRecord[] {
  let sorted = sortedByType.get(type);
  if (!sorted) {
    sorted = Array.from(recordsByType.get(type)?.values() ?? []).sort(
      (left, right) => left.order - right.order || left.id.localeCompare(right.id),
    );
    sortedByType.set(type, sorted);
  }
  return sorted;
}

async function search(
  request: Extract<WorkerRequest, { type: 'search' }>,
  token: number,
): Promise<void> {
  const source = sortedRecords(request.recipeType);
  const terms = recipeSearchTerms(request.query);
  const offset = Math.max(0, request.offset);
  const limit = Math.max(0, request.limit);
  const ids: string[] = [];
  let total = 0;

  for (let start = 0; start < source.length; start += 2_000) {
    const end = Math.min(start + 2_000, source.length);
    for (let index = start; index < end; index += 1) {
      const record = source[index]!;
      if (terms.length) {
        let document = documentsById.get(record.id);
        if (!document) {
          document = buildRecipeSearchDocument(record, catalog);
          documentsById.set(record.id, document);
        }
        if (!matchesRecipeSearch(document, request.recipeType, terms)) continue;
      }
      if (total >= offset && ids.length < limit) ids.push(record.id);
      total += 1;
    }
    if (end < source.length) {
      await yieldToWorkerMessages();
      if (token !== searchToken || request.generation !== generation) return;
    }
  }

  if (token !== searchToken || request.generation !== generation) return;
  self.postMessage({
    type: 'results',
    generation: request.generation,
    id: request.id,
    total,
    ids,
  });
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (request.type === 'init') {
    if (request.generation < generation) return;
    generation = request.generation;
    catalog = new Map();
    documentsById = new Map();
    recordsById = new Map();
    recordsByType.clear();
    sortedByType.clear();
    searchToken += 1;
    return;
  }
  if (request.type === 'reset') {
    if (request.generation < generation) return;
    generation = request.generation;
    documentsById = new Map();
    recordsById = new Map();
    recordsByType.clear();
    sortedByType.clear();
    searchToken += 1;
    return;
  }
  if (request.generation !== generation) return;
  if (request.type === 'appendCatalog') {
    for (const entry of request.catalog) catalog.set(entry.id, entry);
    return;
  }
  if (request.type === 'finishCatalog') {
    self.postMessage({ type: 'catalogReady', generation });
    return;
  }
  if (request.type === 'append') {
    for (const recipe of request.recipes) {
      const previous = recordsById.get(recipe.id);
      if (previous && previous.type !== recipe.type) {
        recordsByType.get(previous.type)?.delete(recipe.id);
        sortedByType.delete(previous.type);
      }
      let records = recordsByType.get(recipe.type);
      if (!records) recordsByType.set(recipe.type, (records = new Map()));
      records.set(recipe.id, recipe);
      recordsById.set(recipe.id, recipe);
      sortedByType.delete(recipe.type);
      documentsById.delete(recipe.id);
    }
    searchToken += 1;
    return;
  }

  const token = ++searchToken;
  void search(request, token);
};
