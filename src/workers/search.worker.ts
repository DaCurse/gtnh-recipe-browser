import { yieldToWorkerMessages } from './yieldToWorkerMessages';
import { compareCatalogOrder } from '../lib/catalog/catalogOrder';
import {
  buildCatalogSearchDocument,
  catalogDocumentMatches,
  parseCatalogSearchQuery,
  type CatalogSearchDocument,
  type CatalogSearchEntry,
} from '../lib/search/catalogSearch';
import { plainNameQuery, sortSearchMatches } from '../lib/search/searchRanking';
import {
  buildTypoIndex,
  typoTolerantMatches,
  type TypoCorrection,
  type TypoIndex,
} from '../lib/search/typoTolerance';

type WorkerRequest =
  | { type: 'init'; generation: number }
  | { type: 'order'; generation: number; ids: string[] }
  | {
      type: 'append';
      generation: number;
      catalog: CatalogSearchEntry[];
      completed: number;
      total: number;
    }
  | {
      type: 'appendDocuments';
      generation: number;
      documents: CatalogSearchDocument[];
      completed: number;
      total: number;
    }
  | { type: 'finish'; generation: number }
  | {
      type: 'search';
      generation: number;
      id: number;
      query: string;
      offset: number;
      limit: number;
    };

/** The entries that are shown, in their order. Without it, all are. */
let ranks: Map<string, number> | undefined;
/** Those of the catalog that are shown. */
let shown: CatalogSearchDocument[] | undefined;
let generation = 0;
let catalog: CatalogSearchDocument[] = [];
let lastQuery: string | null = null;
let lastMatches: CatalogSearchDocument[] = [];
let lastCorrections: TypoCorrection[] = [];
let typoIndex: TypoIndex | undefined;
let searchToken = 0;

async function search(
  request: Extract<WorkerRequest, { type: 'search' }>,
  token: number,
): Promise<void> {
  if (request.query !== lastQuery) {
    const query = parseCatalogSearchQuery(request.query);
    const documents = (shown ??= ranks ? catalog.filter(({ id }) => ranks!.has(id)) : catalog);
    const matches: CatalogSearchDocument[] = [];
    for (let start = 0; start < documents.length; start += 1_000) {
      const end = Math.min(start + 1_000, documents.length);
      for (let index = start; index < end; index += 1) {
        const entry = documents[index]!;
        if (catalogDocumentMatches(entry, query)) matches.push(entry);
      }
      if (end < documents.length) {
        await yieldToWorkerMessages();
        if (token !== searchToken || request.generation !== generation) return;
      }
    }
    const compareOrder = (a: CatalogSearchDocument, b: CatalogSearchDocument) =>
      (ranks?.get(a.id) ?? 0) - (ranks?.get(b.id) ?? 0) || compareCatalogOrder(a, b);
    let corrections: TypoCorrection[] = [];
    const plainText = plainNameQuery(query);
    if (matches.length === 0 && plainText) {
      // Only searches that found nothing pay for typo tolerance.
      typoIndex ??= buildTypoIndex(documents);
      const fallback = typoTolerantMatches(documents, plainText, typoIndex, compareOrder);
      matches.push(...fallback.matches);
      corrections = fallback.corrections;
    } else {
      sortSearchMatches(matches, query, compareOrder);
    }
    if (token !== searchToken || request.generation !== generation) return;
    lastQuery = request.query;
    lastMatches = matches;
    lastCorrections = corrections;
  }

  self.postMessage({
    type: 'results',
    generation: request.generation,
    id: request.id,
    offset: request.offset,
    total: lastMatches.length,
    corrections: lastCorrections,
    ids: lastMatches.slice(request.offset, request.offset + request.limit).map((entry) => entry.id),
  });
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (request.type === 'init') {
    generation = request.generation;
    catalog = [];
    ranks = undefined;
    shown = undefined;
    lastQuery = null;
    lastMatches = [];
    lastCorrections = [];
    typoIndex = undefined;
    searchToken += 1;
    return;
  }
  if (request.generation !== generation) return;
  if (request.type === 'order') {
    ranks = new Map(request.ids.map((id, index) => [id, index]));
    shown = undefined;
    typoIndex = undefined;
    lastQuery = null;
    searchToken += 1;
    return;
  }
  if (request.type === 'append') {
    typoIndex = undefined;
    shown = undefined;
    catalog.push(...request.catalog.map(buildCatalogSearchDocument));
    self.postMessage({
      type: 'progress',
      generation,
      completed: request.completed,
      total: request.total,
    });
    return;
  }
  if (request.type === 'appendDocuments') {
    typoIndex = undefined;
    shown = undefined;
    catalog.push(...request.documents);
    self.postMessage({
      type: 'progress',
      generation,
      completed: request.completed,
      total: request.total,
    });
    return;
  }
  if (request.type === 'finish') {
    self.postMessage({ type: 'ready', generation });
    return;
  }
  const token = ++searchToken;
  void search(request, token);
};
