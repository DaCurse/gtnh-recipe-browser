import { listAt } from './chainLists';
import type { ChainRelevance } from './chainRelevance';
import { dugForms, METEOR, type ChainSource } from './chainSources';
import { NEVER, stagesFrom } from './chainStages';
import type { ChainGraph } from './recipeChain';

/** When to expect what the graph doesn't say the origin of, such as crops and combs. */
const UNKNOWN = 4;
/** What only ever comes out of an ore, such as the crushed and the washed form of it. */
function oreForms(
  { recipes, ids }: ChainGraph,
  { links, ores }: ChainRelevance,
  foreign: (item: number) => boolean,
): Uint8Array {
  const { members, groupsOf, consumers } = links;
  const forms = new Uint8Array(ids.length);
  /** How many recipes make each item without an ore. */
  const others = new Uint32Array(ids.length);
  recipes.forEach(([, , inputs, outputs]) => {
    if (inputs.some((slot) => members(slot).every(foreign))) return;
    for (const item of new Set(outputs.flatMap(members))) others[item]!++;
  });
  const seen = new Uint8Array(recipes.length);
  const queue: number[] = [];
  const mark = (item: number) => {
    if (forms[item]) return;
    forms[item] = 1;
    queue.push(item);
  };
  ores.forEach(mark);
  for (let item = queue.pop(); item !== undefined; item = queue.pop())
    for (const slot of [item, ...listAt(groupsOf, item)])
      for (const recipe of listAt(consumers, slot)) {
        if (seen[recipe] || !members(slot).every((member) => forms[member])) continue;
        if (recipes[recipe]![2].some((input) => members(input).every(foreign))) continue;
        seen[recipe] = 1;
        for (const output of new Set(recipes[recipe]![3].flatMap(members)))
          if (others[output]! && !--others[output]!) mark(output);
      }
  return forms;
}

/** What is the same for every output. */
export function surveySources(
  graph: ChainGraph,
  relevance: ChainRelevance,
  lookup: ReadonlyMap<string, number>,
  sources: readonly ChainSource[],
) {
  const { recipes, ids } = graph;
  const { family, containers, filled, uses, ores, isFluid } = relevance;
  const popular = new Float64Array(family.length);
  const fluids = new Set<number>();
  const solid = new Set<number>();
  const { processors, members } = relevance.links;
  family.forEach((material, node) => {
    popular[material] = Math.max(popular[material]!, uses[node]!);
    if (isFluid[node]) fluids.add(material);
    else if (members(node).some((item) => !filled.has(item) && !containers.has(item)))
      solid.add(material);
  });
  const made = new Set(recipes.flatMap(([, , , outputs]) => outputs.flatMap(members)));
  const { whole } = relevance;
  const known = new Set([...made].map((item) => whole[item]!));
  const starts = new Map<number, ChainSource>();
  /** What only bees make. A nugget of theirs is just another bit of a metal that others make. */
  const combs = new Map<number, ChainSource>();
  for (const source of sources) {
    const node = lookup.get(source.id);
    if (node === undefined) continue;
    if (!source.bees) starts.set(node, source);
    else if (!known.has(whole[node]!)) combs.set(node, source);
  }
  // Meteors also bring whole landscapes, glass and blocks of metal. Of those only an ore counts, and
  // only if it gives something that no ore from elsewhere does.
  const placed = ({ meteors, places }: ChainSource) => !meteors || places.length > 0;
  const dug = new Set(
    [...starts].filter(([, source]) => placed(source)).map(([node]) => whole[node]!),
  );
  for (const [node, source] of starts) {
    if (placed(source)) continue;
    const gives = [...listAt(processors, node)].flatMap((recipe) =>
      recipes[recipe]![3].slice(0, 1).flatMap(members),
    );
    if (!ores.has(node) || [node, ...gives].some((item) => dug.has(whole[item]!)))
      starts.delete(node);
  }
  const reckon = () =>
    stagesFrom(
      graph,
      relevance,
      (node, made) => starts.get(node)?.stage ?? (made || ores.has(node) ? undefined : UNKNOWN),
    );
  // A meteor is as late as what it takes, and may still bring the ore of a far planet long before a
  // rocket gets there.
  const at = reckon();
  /** What machines gather from afar. */
  const gathered = new Map([...starts].filter(([, { collectors }]) => collectors));
  // Nobody waits for a machine in orbit to bring what others make long before.
  for (const [node, { places, stage }] of gathered)
    if (!places.length && at[node]! < stage) starts.delete(node);
  for (const [node, source] of starts) {
    const { meteors, places, pages: every = [], collectors = [] } = source;
    if (!meteors) continue;
    const nearest = places.length ? source.stage : Infinity;
    const afar = collectors.flatMap(({ pages }) => pages);
    const pages = every.slice(0, every.length - afar.length);
    const landed = pages.slice(0, -meteors.length);
    const falls = meteors
      .map((focus, index) => ({
        focus,
        page: pages[landed.length + index]!,
        stage: Math.max(METEOR, at[lookup.get(focus)!] ?? NEVER),
      }))
      .sort((one, other) => one.stage - other.stage);
    const sooner = falls.filter(({ stage }) => stage < nearest);
    starts.set(node, {
      ...source,
      meteors: falls.map(({ focus }) => focus),
      pages: [
        ...sooner.map(({ page }) => page),
        ...landed,
        ...falls.slice(sooner.length).map(({ page }) => page),
        ...afar,
      ],
      stage: Math.min(nearest, falls[0]!.stage),
    });
  }
  const stages = reckon();
  // Asteroids have ores that no planet has.
  recipes.forEach(([, , inputs, outputs], recipe) => {
    if (!inputs.length || !relevance.mines(recipe)) return;
    for (const output of outputs) {
      const forms = dugForms(ids[output]!).map((id) => lookup.get(id));
      const raw = forms[0];
      if (raw === undefined || forms.some((form) => form !== undefined && starts.has(form)))
        continue;
      const stage = Math.ceil(relevance.stageOf(recipe));
      starts.set(raw, { id: ids[raw]!, stage, places: [], asteroid: true });
    }
  });
  /** Neither made nor found, such as the combs of bees and the leaves of crops. */
  const foreign = (item: number) => !made.has(item) && !starts.has(item) && !ores.has(item);
  const oreForm = oreForms(graph, relevance, foreign);
  return { starts, combs, gathered, stages, popular, fluids, solid, foreign, oreForm };
}

export type SourceSurvey = ReturnType<typeof surveySources>;
