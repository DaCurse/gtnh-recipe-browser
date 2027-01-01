import { machineStages } from '../generated/machineStages';
import { ChainRelevance } from './chainRelevance';
import { minedForms, type ChainSource } from './chainSources';
import { searchWithExtras } from './recipeChainExtras';
import { surveySources, type SourceSurvey } from './chainSurvey';
import type { ChainLine, ChainWay } from './chainSourceWays';
import { findSources } from './recipeChainSources';
import { sourcesThrough } from './recipeChainThrough';
/** Dataset-derived incidence graph. Nodes keep exact IDs, including NBT and fluid identity. */
export type ChainRecipe = [
  shard: number,
  record: number,
  inputs: number[],
  outputs: number[],
  tools: number[],
  /** The chance of each output, if one of them has less than 100%. */
  chances?: number[],
];
export interface ChainGraph {
  ids: string[];
  groups: Array<[number, number[]]>;
  shards: string[];
  /** The recipe type of each shard. */
  machines?: string[];
  recipes: ChainRecipe[];
  /** Two recipes in a row that give more of an item than the first one takes. */
  gains?: Array<[item: number, first: number, last: number]>;
  /** The recipes that take finished things apart, as NEI sorts them. */
  recycling?: number[];
  /** The voltage tier of each recipe: 0 for LV and for recipes without power. */
  tiers?: number[];
}
/** The graph of a format 7 dataset. */
export interface ChainIndex extends ChainGraph {
  schemaVersion: 1;
  datasetId: string;
  manifestSha256: string;
}
export interface ChainReference {
  shardId: string;
  record: number;
  /** The same step in other machines. */
  alsoIn?: ChainReplacement[];
  /** The step that makes the output's material from something else, if that says something. */
  key?: true;
}
export interface ChainReplacement {
  machine: string;
  shardId: string;
  record: number;
  /** The fluids it takes that the route has in cells, or the other way round. */
  carried?: string[];
}
/** Routes that go about it in the same way. */
export interface ChainMethod {
  /** What tells it from the other methods, or what its machine takes if nothing does. */
  through: string;
  /** The recipe type with which its first route makes the target's material from others. */
  machine?: string;
  /** Its routes among all of a path, the best first. */
  routes: number[];
}
export interface ChainPath {
  targetId: string;
  status: 'found' | 'not-found' | 'proof-limit' | 'search-limit';
  steps: ChainReference[];
  alternatives?: ChainReference[][];
  /** The routes by method, the best first. Only the search with extras tells them apart. */
  methods?: ChainMethod[];
  limited?: boolean;
  /** Even the best route is a stretch, so there may be no sensible one. */
  farFetched?: boolean;
}
export interface ChainSearchOptions {
  maxDepth: number;
  allowExtras: boolean;
  routeLimit?: number;
  /** What each route goes through on its way. Only the search with extras can do that. */
  through?: string;
  /** The route that comes first, if it is known. */
  line?: ChainLine;
  /** The recipe that gives the input out of nothing, so that each route begins with it. */
  first?: ChainReference;
}
export interface ChainProgress {
  visited: number;
  recipes: number;
}

export function validateChainGraph(
  value: unknown,
  datasetId: string,
  manifestSha256: string,
): ChainIndex {
  const graph = value as ChainIndex;
  if (
    !graph ||
    graph.schemaVersion !== 1 ||
    graph.datasetId !== datasetId ||
    graph.manifestSha256 !== manifestSha256 ||
    !Array.isArray(graph.ids) ||
    !graph.ids.every((id) => typeof id === 'string') ||
    new Set(graph.ids).size !== graph.ids.length ||
    !Array.isArray(graph.shards) ||
    !graph.shards.every((id) => typeof id === 'string') ||
    new Set(graph.shards).size !== graph.shards.length ||
    !Array.isArray(graph.groups) ||
    !Array.isArray(graph.recipes)
  )
    throw new Error('Invalid recipe chain index identity');
  const node = (id: unknown) =>
    Number.isSafeInteger(id) && Number(id) >= 0 && Number(id) < graph.ids.length;
  const nodes = (ids: unknown): ids is number[] => Array.isArray(ids) && ids.every(node);
  const groups = new Set<number>();
  for (const group of graph.groups) {
    if (
      !Array.isArray(group) ||
      group.length !== 2 ||
      !node(group[0]) ||
      !nodes(group[1]) ||
      groups.has(group[0])
    )
      throw new Error('Invalid chain ingredient group');
    groups.add(group[0]);
  }
  if (graph.groups.some(([, members]) => members.some((id) => groups.has(id))))
    throw new Error('Nested chain ingredient group');
  for (const recipe of graph.recipes) {
    if (
      !Array.isArray(recipe) ||
      recipe.length !== 5 ||
      !Number.isSafeInteger(recipe[0]) ||
      recipe[0] < 0 ||
      recipe[0] >= graph.shards.length ||
      !Number.isSafeInteger(recipe[1]) ||
      recipe[1] < 0 ||
      !nodes(recipe[2]) ||
      !nodes(recipe[3]) ||
      !nodes(recipe[4])
    )
      throw new Error('Invalid chain recipe reference');
  }
  return graph;
}

const RESEARCHES = /:(Scanner|Research%20Station)$/;

/**
 * NEI shows an item beside what it is scanned for to learn how that is made. No machine turns the
 * one into the other, so such a recipe leads nowhere. What only a scanner gives is really made.
 */
function withoutResearch(graph: ChainGraph): ChainGraph {
  const { machines = [], recipes } = graph;
  const researches = machines.map((machine) => RESEARCHES.test(machine));
  if (!researches.includes(true)) return graph;
  const made = new Set(recipes.flatMap(([shard, , , made]) => (researches[shard] ? [] : made)));
  return {
    ...graph,
    recipes: recipes.map((recipe) => {
      const [shard, record, inputs, outputs, ...rest] = recipe;
      return researches[shard] && outputs.some((output) => made.has(output))
        ? [shard, record, inputs, [], ...rest]
        : recipe;
    }),
  };
}

/** A recipe that gives any of a group gives each item of it. No dataset has one so far. */
function withExactOutputs(graph: ChainGraph): ChainGraph {
  const groups = new Map(graph.groups);
  if (!graph.recipes.some(([, , , outputs]) => outputs.some((output) => groups.has(output))))
    return graph;
  return {
    ...graph,
    recipes: graph.recipes.map(([shard, record, inputs, outputs, tools]) => [
      shard,
      record,
      inputs,
      outputs.flatMap((output) => groups.get(output) ?? output),
      tools,
    ]),
  };
}

/** Puts a recipe before all routes that were found. */
function beginWith(first: ChainReference, path: ChainPath): ChainPath {
  if (path.status !== 'found') return path;
  const longer = (steps: ChainReference[]) => [first, ...steps];
  return {
    ...path,
    steps: longer(path.steps),
    ...(path.alternatives && { alternatives: path.alternatives.map(longer) }),
  };
}

/** Reachability, not a quantity/energy planner. Never invents edges between material forms. */
export class RecipeChainGraph {
  private readonly lookup: Map<string, number>;
  private readonly members: Map<number, number[]>;
  private readonly memberOf = new Map<number, number[]>();
  private readonly consumers = new Map<number, number[]>();
  private relevance?: ChainRelevance;
  private survey?: SourceSurvey;
  private readonly graph: ChainGraph;
  constructor(everything: ChainGraph) {
    const graph = (this.graph = withExactOutputs(withoutResearch(everything)));
    this.lookup = new Map(graph.ids.map((id, index) => [id, index]));
    this.members = new Map(graph.groups);
    for (const [group, members] of graph.groups)
      for (const member of members) {
        const groups = this.memberOf.get(member) ?? [];
        groups.push(group);
        this.memberOf.set(member, groups);
      }
    graph.recipes.forEach((recipe, index) => {
      if (!recipe[2].length || !recipe[3].length) return;
      for (const input of new Set([...recipe[2], ...recipe[4]])) {
        const recipes = this.consumers.get(input) ?? [];
        recipes.push(index);
        this.consumers.set(input, recipes);
      }
    });
  }

  private ranking(): ChainRelevance {
    return (this.relevance ??= new ChainRelevance(this.graph, machineStages));
  }

  /** What a player can gather to make something, the easiest first. */
  async sources(
    all: readonly ChainSource[],
    output: string,
    maxDepth: number,
    signal?: AbortSignal,
    through?: string,
  ): Promise<ChainWay[]> {
    const target = this.lookup.get(output);
    const middle =
      through === undefined || through === output ? target : this.lookup.get(this.known(through));
    if (target === undefined || middle === undefined) return [];
    const relevance = this.ranking();
    this.survey ??= surveySources(this.graph, relevance, this.lookup, all);
    const options = { target, middle, maxDepth, signal };
    return middle === target
      ? findSources(this.graph, relevance, this.survey, target, options)
      : sourcesThrough(this.graph, relevance, this.survey, options);
  }

  /** Where to find an item itself, once a search for sources has sorted them. */
  sourceOf(output: string): ChainSource | undefined {
    return [output, ...minedForms(output)]
      .map((id) => this.survey?.starts.get(this.lookup.get(id) ?? -1))
      .find((source) => source);
  }

  /** What stands for an item that no recipe has: small ores go by what they drop. */
  private known(id: string): string {
    return this.lookup.has(id) ? id : (minedForms(id)[1] ?? id);
  }

  async search(
    inputs: string[],
    outputs: string[],
    options: ChainSearchOptions,
    signal?: AbortSignal,
    onProgress?: (progress: ChainProgress) => void,
  ): Promise<ChainPath[]> {
    const paths = await this.searchFrom(inputs, outputs, options, signal, onProgress);
    const { first } = options;
    return first ? paths.map((path) => beginWith(first, path)) : paths;
  }

  private async searchFrom(
    inputs: string[],
    outputs: string[],
    options: ChainSearchOptions,
    signal?: AbortSignal,
    onProgress?: (progress: ChainProgress) => void,
    excluded = new Set<number>(),
    enumerate = true,
  ): Promise<ChainPath[]> {
    const maxDepth = Math.max(1, Math.min(32, Math.floor(options.maxDepth) || 12));
    const routeLimit = Math.max(1, Math.min(50, Math.floor(options.routeLimit ?? 10)));
    if (options.allowExtras) {
      return searchWithExtras(this.graph, this.ranking(), this.lookup, {
        inputs,
        outputs,
        maxDepth,
        routeLimit,
        signal,
        onProgress,
        line: options.line,
        through: options.through && this.known(options.through),
      });
    }
    const depth = new Int16Array(this.graph.ids.length).fill(-1);
    const via = new Int32Array(this.graph.ids.length).fill(-1);
    const representative = new Int32Array(this.graph.ids.length).fill(-1);
    const fired = new Uint8Array(this.graph.recipes.length);
    const queue: number[] = [];
    let considered = 0;
    const mark = (id: number, level: number, recipe: number, actual = id) => {
      if (depth[id]! >= 0) return;
      depth[id] = level;
      via[id] = recipe;
      representative[id] = actual;
      queue.push(id);
    };
    const publish = (id: number, level: number, recipe: number) => {
      // A produced group can yield its alternatives. Merely accepting an item
      // in a group must never freely convert it into the group's other members.
      for (const member of this.members.get(id) ?? [id]) {
        mark(member, level, recipe);
        for (const group of this.memberOf.get(member) ?? []) mark(group, level, recipe, member);
      }
    };
    for (const id of inputs) {
      const node = this.lookup.get(id);
      if (node !== undefined) publish(node, 0, -1);
    }
    const targets = outputs.map((id) => this.lookup.get(id));
    const active = () => {
      if (signal?.aborted) throw new DOMException('Search cancelled', 'AbortError');
    };
    for (let head = 0; head < queue.length; head++) {
      active();
      if (targets.every((id) => id !== undefined && depth[id]! >= 0)) break;
      const current = queue[head]!;
      if (depth[current]! >= maxDepth) continue;
      for (const index of this.consumers.get(current) ?? []) {
        if (fired[index] || excluded.has(index)) continue;
        considered++;
        const recipe = this.graph.recipes[index]!;
        if (
          ![...recipe[2], ...recipe[4]].every(
            (id) => depth[id]! >= 0 && depth[id]! <= depth[current]!,
          )
        )
          continue;
        fired[index] = 1;
        for (const output of recipe[3]) publish(output, depth[current]! + 1, index);
      }
      if (head % 2048 === 0) {
        onProgress?.({ visited: head + 1, recipes: considered });
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    active();
    onProgress?.({ visited: queue.length, recipes: considered });
    const proofs = new Map<string, number[]>();
    const paths: ChainPath[] = outputs.map((targetId, targetIndex) => {
      const target = targets[targetIndex];
      if (target === undefined || depth[target]! < 0)
        return { targetId, status: 'not-found', steps: [] };
      const steps = new Set<number>();
      const visit = (node: number): boolean => {
        const index = via[node]!;
        if (index < 0 || steps.has(index)) return true;
        if (steps.size >= 128) return false;
        const recipe = this.graph.recipes[index]!;
        for (const input of [...recipe[2], ...recipe[4]]) {
          const actual = representative[input]!;
          if (!visit(actual < 0 ? input : actual)) return false;
        }
        steps.add(index);
        return steps.size <= 128;
      };
      if (!visit(target)) return { targetId, status: 'proof-limit', steps: [] };
      proofs.set(targetId, [...steps]);
      return {
        targetId,
        status: 'found',
        steps: [...steps].map((index) => {
          const recipe = this.graph.recipes[index]!;
          return { shardId: this.graph.shards[recipe[0]]!, record: recipe[1] };
        }),
      };
    });
    const recordIndices = new Map<string, Map<number, number>>();
    const recordIndex = (step: ChainReference) => {
      let records = recordIndices.get(step.shardId);
      if (!records) {
        records = new Map();
        this.graph.recipes.forEach((recipe, index) => {
          if (this.graph.shards[recipe[0]] === step.shardId) records!.set(recipe[1], index);
        });
        recordIndices.set(step.shardId, records);
      }
      return records.get(step.record)!;
    };
    if (enumerate)
      for (const path of paths) {
        if (path.status !== 'found' || !path.steps.length) continue;
        const routes = [path.steps];
        const queue = [{ banned: excluded, proof: proofs.get(path.targetId) ?? [] }];
        const seen = new Set<string>();
        let attempts = 0;
        for (
          let cursor = 0;
          cursor < queue.length && routes.length < routeLimit && attempts < routeLimit * 12;
          cursor++
        ) {
          const candidate = queue[cursor]!;
          for (const banned of candidate.proof) {
            if (routes.length >= routeLimit || attempts >= routeLimit * 12) break;
            const exclusions = new Set([...candidate.banned, banned]);
            const key = [...exclusions].sort((a, b) => a - b).join(',');
            if (seen.has(key)) continue;
            seen.add(key);
            attempts++;
            active();
            const [alternative] = await this.searchFrom(
              inputs,
              [path.targetId],
              options,
              signal,
              onProgress,
              exclusions,
              false,
            );
            if (alternative?.status !== 'found') continue;
            if (
              !routes.some((route) => JSON.stringify(route) === JSON.stringify(alternative.steps))
            )
              routes.push(alternative.steps);
            const indices = alternative.steps.map(recordIndex);
            queue.push({ banned: exclusions, proof: indices });
          }
        }
        path.alternatives = routes.slice(1);
        path.limited = true;
      }
    return paths;
  }
}
