import type { ChainRelevance } from './chainRelevance';
import { TERRAIN, type ChainSource } from './chainSources';
import type { ChainWay, LastWay, SourceWay } from './chainSourceWays';
import type { SourceSurvey } from './chainSurvey';
import type { ChainGraph, ChainReference } from './recipeChain';

/** Something that bees, crops, mobs, trades, recyclers or a machine without inputs give. */
interface AsideStart {
  node: number;
  source: ChainSource;
  /** The recipe that gives it, if a machine does, and how often. */
  maker?: number;
  chance?: number;
  /** Whether its material has no other origin. If it has, that is the one to go on from. */
  own?: boolean;
  /** Whether something else is what its crop or machine is for, as saplings are to a tree. */
  byproduct?: boolean;
}

/** How many of these to list if nothing else leads to an output. */
const LOOSE = 6;

/** The materials that a player has from the start without digging for them, such as wood. */
function atHand({ whole, ores }: ChainRelevance, stages: Uint8Array): Set<number> {
  const all = new Set<number>();
  stages.forEach((stage, node) => stage || all.add(whole[node]!));
  for (const ore of ores) all.delete(whole[ore]!);
  return all;
}

/** Where things come from that few players think of first, those together that make up one way. */
export function asideSources(
  graph: ChainGraph,
  relevance: ChainRelevance,
  lookup: ReadonlyMap<string, number>,
  sources: readonly ChainSource[],
  starts: ReadonlyMap<number, ChainSource>,
  /** When each item is within reach. */
  stages: Uint8Array,
): AsideStart[][] {
  const { recipes, ids } = graph;
  const { whole, ores } = relevance;
  const hand = atHand(relevance, stages);
  const groups = new Map<string, AsideStart[]>();
  /** What is found, or made of something else. */
  const elsewhere = new Set([...starts.keys()].map((node) => whole[node]!));
  for (const [, , inputs, outputs] of recipes)
    for (const output of inputs.length ? outputs : [])
      if (!inputs.some((slot) => whole[slot] === whole[output])) elsewhere.add(whole[output]!);
  const add = (group: string, start: AsideStart) => {
    const own = !elsewhere.has(whole[start.node]!);
    // Nobody fishes for sticks, but who asks for something that is sold may want to buy it.
    if (!own && hand.has(whole[start.node]!) && start.source.aside !== 'trades') return;
    groups.set(group, [...(groups.get(group) ?? []), { own, ...start }]);
  };
  const made = new Set(
    recipes.flatMap(([, , , outputs]) =>
      outputs.flatMap(relevance.links.members).map((item) => whole[item]!),
    ),
  );
  /** The ores that are there before anybody farms mobs. */
  const near = new Map<number, number>();
  for (const [node, { stage }] of starts)
    if (ores.has(node)) near.set(whole[node]!, Math.min(stage, near.get(whole[node]!) ?? stage));
  for (const source of sources) {
    const node = lookup.get(source.id);
    if (node === undefined || !source.aside) continue;
    // A nugget from bees is just another bit of a metal that others make.
    if (source.aside === 'bees' && made.has(whole[node]!)) continue;
    // Nobody hunts golems for the iron that is in the ground.
    if (source.aside === 'mobs' && near.get(whole[node]!)! <= source.stage) continue;
    // Mobs drop odds and ends of many things.
    add(source.aside, { node, source, byproduct: source.aside === 'mobs' || source.byproduct });
  }
  /** The best recipe of each machine for each thing. */
  const makers = new Map<string, { maker: number; chance: number; node: number }>();
  recipes.forEach(([, , inputs, outputs, , chances], maker) => {
    if (inputs.length) return;
    outputs.forEach((node, index) => {
      const key = `${relevance.machine(maker)} ${node}`;
      const chance = chances?.[index] ?? 1;
      if (chance > (makers.get(key)?.chance ?? 0)) makers.set(key, { maker, chance, node });
    });
  });
  for (const { maker, chance, node } of makers.values()) {
    const alone = single(graph, maker);
    add(alone ? `only ${node}` : relevance.machine(maker), {
      node,
      maker,
      chance,
      byproduct: recipes[maker]![3][0] !== node && !relevance.loss(maker, recipes[maker]![3][0]!),
      source: { id: ids[node]!, stage: Math.ceil(relevance.stageOf(maker)), places: [] },
      ...(alone && { own: true }),
    });
  }
  return [...groups.values()];
}

/** Whether a machine gives a single thing, which says more about it than its name. */
const single = ({ recipes }: ChainGraph, maker: number) => recipes[maker]![3].length === 1;

interface AsideOptions {
  graph: ChainGraph;
  relevance: ChainRelevance;
  survey: SourceSurvey;
  target: number;
  /** What the way from an item to the output costs. */
  ahead: (node: number) => number;
  wayOf: (node: number, source: ChainSource) => SourceWay | undefined;
}

export interface AsideWays {
  /** The easiest way of each kind. */
  last: LastWay[];
  /** The ways to come by the output itself, which take no steps. */
  itself: LastWay[];
  /** Ways that say less about the output, for when there is no other. */
  spare: LastWay[];
  /** More ways of the same kinds, for when an output has no ore or plant to start with. */
  lines: () => LastWay[];
}

function referenceOf({ recipes, shards }: ChainGraph, recipe: number): ChainReference {
  const [shard, record] = recipes[recipe]!;
  return { shardId: shards[shard]!, record };
}

/** The ways to come by the output itself, which take no steps. */
function waysToItself({
  graph,
  relevance,
  survey: { starts, asides, gathered },
  target,
}: Omit<AsideOptions, 'ahead' | 'wayOf'>): LastWay[] {
  const { ids } = graph;
  const found = starts.get(target);
  const itself: LastWay[] = [];
  const line = { steps: [], nodes: [target], cost: 0 };
  if (!TERRAIN.includes(ids[target]!) && (!found?.places.length || found.collectors)) {
    for (const { source, maker } of asides.flat().filter(({ node }) => node === target)) {
      const { aside, stage, by } = source;
      const own: Partial<ChainWay> =
        maker !== undefined
          ? { maker: relevance.machine(maker) }
          : { collector: by ?? ids[target]!, ...(aside === 'mobs' && { mobs: true }) };
      const first = maker === undefined ? undefined : referenceOf(graph, maker);
      itself.push({
        stage,
        way: {
          ...own,
          sources: [
            {
              ...source,
              line,
              ...(first && { first }),
              ...(aside === 'mobs' && found?.drop && { drop: true as const }),
            },
          ],
        },
      });
    }
  }
  const afar = gathered.get(target);
  for (const { machine, stage, pages } of afar?.collectors ?? [])
    itself.push({
      stage,
      way: { collector: machine, sources: [{ ...afar!, stage, pages, line }] },
    });
  return itself;
}

export function asideWays({
  graph,
  relevance,
  survey,
  target,
  ahead,
  wayOf,
}: AsideOptions): AsideWays {
  const { recipes, ids } = graph;
  const { whole } = relevance;
  const { starts, asides, stages } = survey;
  const hand = atHand(relevance, stages);
  /** Whether the same machine makes the same of something that lies around, as methane of any plant. */
  const byAnything = (step: number, given: number) =>
    recipes.some(
      ([, , , outputs], recipe) =>
        outputs.includes(given) &&
        relevance.machine(recipe) === relevance.machine(step) &&
        relevance
          .inputsOf(recipe)
          .some(
            (item) => starts.has(item) && !relevance.ores.has(item) && !starts.get(item)!.stage,
          ),
    );
  /** Whether a machine does the same without something, as only scrap is needed for amplifier. */
  const needless = (step: number, node: number) =>
    recipes.some(
      ([, , inputs, outputs], recipe) =>
        inputs.length > 0 &&
        outputs.some((output) => recipes[step]![3].includes(output)) &&
        relevance.machine(recipe) === relevance.machine(step) &&
        inputs.every((slot) => slot !== node && recipes[step]![2].includes(slot)),
    );
  /** Whether a way is about what it starts with, as some combs have a bit of everything in them. */
  const meant = (
    { steps, nodes, main, turn }: SourceWay,
    { node, source, own, byproduct }: AsideStart,
  ) => {
    if (whole[node] === whole[target] && source.aside !== 'bees')
      // Nobody needs a rare tree for wood, or the ore itself to make it of something else.
      return main && !hand.has(whole[target]!);
    if (!own || byproduct) return false;
    const [step, given] = [steps[0]!, nodes[1]!];
    return (
      turn !== undefined &&
      whole[given] === whole[target] &&
      (!relevance.loss(step, given) || recipes[step]![3][0] === given) &&
      (source.aside === 'bees' || !(needless(step, node) || byAnything(step, given)))
    );
  };
  /** Whether a way only goes through what is made for the output, as amplifier is for UU-Matter. */
  const madeFor = ({ main, nodes, turn }: SourceWay) =>
    main &&
    turn !== undefined &&
    whole[nodes[1]!] !== whole[target] &&
    nodes
      .slice(0, -1)
      .every((node) => whole[node] === whole[target] || relevance.purposeMade(node));
  const listed = ({ source, maker }: AsideStart, one: SourceWay): LastWay => {
    const { steps, nodes, cost, stage, turn } = one;
    const key = relevance.keyStep(steps, target);
    const many = maker !== undefined && !(single(graph, maker) && turn !== undefined);
    return {
      stage,
      way: {
        machine: key === undefined ? undefined : relevance.machine(key),
        ...(many && { maker: relevance.machine(maker) }),
        sources: [
          {
            ...source,
            line: { steps, nodes, cost },
            ...(maker !== undefined && { first: referenceOf(graph, maker) }),
          },
        ],
      },
    };
  };
  const last: LastWay[] = [];
  const spare: Array<{ start: AsideStart; way: SourceWay }> = [];
  const found = starts.get(target);
  // Nobody needs any of this for what lies around everywhere.
  const plenty = found && !found.places.length && !found.drop && !found.collectors;
  for (const group of plenty ? [] : asides) {
    // Who can have the thing itself takes no detour.
    if (group.some(({ node }) => node === target)) continue;
    const near = group
      .filter(
        ({ node, source }) =>
          !starts.has(node) &&
          ahead(node) < Infinity &&
          (source.aside !== 'trades' ||
            (relevance.bare(node) === target && !hand.has(whole[node]!))),
      )
      .sort(
        (one, other) =>
          ahead(one.node) - ahead(other.node) || (other.chance ?? 1) - (one.chance ?? 1),
      );
    for (const start of near) {
      const way = wayOf(start.node, start.source);
      if (!way) continue;
      if (meant(way, start)) {
        last.push(listed(start, way));
        break;
      }
      if (way.main && spare.length < LOOSE) spare.push({ start, way });
    }
  }
  const linesOf = () => {
    const lines = new Map<string, LastWay>();
    for (const start of plenty ? [] : asides.flat()) {
      const { node, source, maker, own, byproduct } = start;
      if (!own || byproduct || maker !== undefined || node === target) continue;
      if (starts.has(node) || ahead(node) === Infinity || !relevance.purposeMade(node)) continue;
      const way = wayOf(node, source);
      if (!way || !madeFor(way)) continue;
      const turn = way.turn!;
      const from = relevance.bare(way.nodes[way.steps.lastIndexOf(turn)]!);
      const one = listed(start, way);
      const key = relevance.needsOf(turn);
      const other = lines.get(key);
      if (!other) {
        lines.set(key, { ...one, way: { ...one.way, from: ids[from]! } });
        continue;
      }
      other.way.sources.push(...one.way.sources);
      other.way.sources.sort((one, other) => one.stage - other.stage);
      other.stage = Math.min(other.stage, one.stage);
    }
    return [...lines.values()];
  };
  return {
    last,
    itself: waysToItself({ graph, relevance, survey, target }),
    lines: linesOf,
    spare: spare.map(({ start, way }) => listed(start, way)),
  };
}
