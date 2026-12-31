/// <reference lib="webworker" />
import { openDatasetSource } from '../lib/dataset/datasetSource';
import type { StoreVersion } from '../lib/dataset/store/storeFormat';
import { chainSources, isSourcePage, type ChainSource } from '../lib/finder/chainSources';
import { RecipeChainGraph, type ChainReference } from '../lib/finder/recipeChain';
import type { ChainLine } from '../lib/finder/chainSourceWays';

let graph: RecipeChainGraph | undefined;
let loadSources: (() => Promise<ChainSource[]>) | undefined;
let generation = 0;
let pending: AbortController | undefined;
const describe = (error: unknown) =>
  error instanceof Error
    ? { name: error.name, message: error.message }
    : { name: 'Error', message: String(error) };
self.onmessage = (
  event: MessageEvent<
    | { type: 'init'; datasetId: string; description: StoreVersion; url: string }
    | {
        type: 'search';
        id: number;
        inputs: string[];
        outputs: string[];
        maxDepth: number;
        allowExtras: boolean;
        routeLimit?: number;
        line?: ChainLine;
        first?: ChainReference;
        through?: string;
      }
    | { type: 'sources'; id: number; output: string; maxDepth: number; through?: string }
    | { type: 'cancel' }
  >,
) => {
  const request = event.data;
  pending?.abort();
  const current = ++generation;
  if (request.type === 'cancel') return;
  if (request.type === 'init') {
    graph = undefined;
    loadSources = undefined;
    void (async () => {
      const { description, url, datasetId } = request;
      const source = await openDatasetSource(description, url, datasetId);
      const value = await source.chainGraph();
      if (current !== generation) return;
      graph = new RecipeChainGraph(value);
      let sources: Promise<ChainSource[]> | undefined;
      loadSources = () => {
        sources ??= Promise.all(
          source.manifest.specialDataShards
            .filter(({ logicalId }) => isSourcePage(logicalId))
            .map((shard) => source.special(shard)),
        ).then((records) => chainSources(records.flat()));
        sources.catch(() => (sources = undefined));
        return sources;
      };
      self.postMessage({ type: 'ready', recipes: value.recipes.length });
    })().catch((error: unknown) => {
      if (current === generation) self.postMessage({ type: 'error', ...describe(error) });
    });
    return;
  }
  if (!graph) return;
  const controller = new AbortController();
  pending = controller;
  const fail = (error: unknown) => {
    if (current === generation)
      self.postMessage({ type: 'error', id: request.id, ...describe(error) });
  };
  if (request.type === 'sources') {
    const { id, output, maxDepth, through } = request;
    void (async () => {
      const all = await loadSources!();
      const ways = await graph!.sources(all, output, maxDepth, controller.signal, through);
      const found = graph!.sourceOf(output) ?? all.find((source) => source.id === output);
      if (current === generation) self.postMessage({ type: 'sources', id, ways, found });
    })().catch(fail);
    return;
  }
  void graph
    .search(request.inputs, request.outputs, request, controller.signal, (progress) => {
      if (current === generation)
        self.postMessage({ type: 'progress', id: request.id, ...progress });
    })
    .then((paths) => {
      if (current === generation) self.postMessage({ type: 'results', id: request.id, paths });
    })
    .catch(fail);
};
