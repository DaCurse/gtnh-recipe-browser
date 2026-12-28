import { listAt, weights, type ChainRelevance } from './chainRelevance';
import type { ChainSource } from './chainSources';
import type { ChainGraph } from './recipeChain';
import { waysTo } from './recipeChainAhead';

interface SourcesOptions {
  maxDepth: number;
  /** How many to list. */
  limit: number;
  signal?: AbortSignal;
}

/** How much worse than the best start others may be. */
const SPREAD = 14;
/** How many recipes take a fluid that is there in any factory. */
const UTILITY = 150;
/** How many materials give a byproduct that says nothing about where it came from. */
const COMMON = 200;
/** What it costs a solid to start with a plant, air or lava: metals come from ores. */
const UNLIKELY = 5;
/** The share of the ways that need a material which nothing else can replace. */
const ESSENTIAL = 0.8;
/** The share of the ways that have to lead through it. */
const GIVEN = 0.1;

/** Ores as items. Those that no vein has can't be had at all. */
const ORE = /^i:.*(blockores|metaitem\.03:5\d{3}$|oreRaw|RawOre|rawOre)/;
const NEVER = 13;
const isOre = ({ id, places }: ChainSource) => places.length > 0 && id.startsWith('i:');

/** The stage of the game that each item is within reach at, by the latest thing it can't avoid. */
function stagesFrom(
  { recipes, ids }: ChainGraph,
  relevance: ChainRelevance,
  sources: ReadonlyMap<number, ChainSource>,
): Uint8Array {
  const { members, groupsOf, consumers } = relevance.links;
  const made = new Uint8Array(ids.length);
  for (const [, , , outputs] of recipes)
    for (const output of outputs) for (const item of members(output)) made[item] = 1;
  const stages = new Uint8Array(ids.length).fill(NEVER);
  const missing = Uint8Array.from(recipes, ([, , inputs]) => inputs.length);
  const layers = Array.from({ length: NEVER + 1 }, (): number[] => []);
  let stage = 0;
  const reach = (node: number, at: number) => {
    if (at >= stages[node]!) return;
    stages[node] = at;
    layers[at]!.push(node);
  };
  ids.forEach((id, node) => {
    const source = sources.get(node);
    if (source) reach(node, source.stage);
    else if (!made[node] && !ORE.test(id)) reach(node, 0);
  });
  const finish = (recipe: number) => {
    const at = Math.min(NEVER - 1, Math.max(stage, Math.ceil(relevance.stageOf(recipe))));
    for (const output of recipes[recipe]![3]) for (const item of members(output)) reach(item, at);
  };
  recipes.forEach(([, , inputs], recipe) => {
    if (!inputs.length) finish(recipe);
  });
  const done = new Uint8Array(ids.length);
  for (; stage < NEVER; stage++)
    for (const node of layers[stage]!) {
      if (done[node]) continue;
      done[node] = 1;
      for (const group of listAt(groupsOf, node)) reach(group, stage);
      for (const recipe of listAt(consumers, node)) if (--missing[recipe]! === 0) finish(recipe);
    }
  return stages;
}

/** Finds what a player can gather to make something, the easiest first. */
export async function findSources(
  graph: ChainGraph,
  relevance: ChainRelevance,
  lookup: ReadonlyMap<string, number>,
  sources: readonly ChainSource[],
  target: number,
  { maxDepth, limit, signal }: SourcesOptions,
): Promise<ChainSource[]> {
  const { recipes, ids, gains = [] } = graph;
  const { members } = relevance.links;
  const { family, containers, filled, weight, origins, uses } = relevance;
  const popular = new Float64Array(family.length);
  const fluids = new Set<number>();
  const solid = new Set<number>();
  family.forEach((material, node) => {
    popular[material] = Math.max(popular[material]!, uses[node]!);
    if (ids[node]!.startsWith('f:')) fluids.add(material);
    else if (!filled.has(node) && !containers.has(node) && node < ids.length) solid.add(material);
  });
  const starts = new Map<number, ChainSource>();
  for (const source of sources) {
    const node = lookup.get(source.id);
    if (node !== undefined) starts.set(node, source);
  }
  const stages = stagesFrom(graph, relevance, starts);
  let paused = performance.now();
  const pause = async () => {
    signal?.throwIfAborted();
    if (performance.now() - paused < 30) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
    paused = performance.now();
    signal?.throwIfAborted();
  };
  // Europium oxide and europium make more europium, but steel and coal only change its shape.
  const grows = new Set(
    gains.filter(([item]) => family[item] === family[target]).flatMap(([, ...steps]) => steps),
  );
  const { ahead, via, onto } = await waysTo(relevance, recipes, target, {
    // A cell only holds what it is filled with, and helium only cools hot osmiridium.
    idle: (recipe, slot, output) =>
      (containers.has(slot) && family[slot] !== family[output]) ||
      (!grows.has(recipe) &&
        recipes[recipe]![2].some(
          (other) =>
            other !== slot &&
            family[other] !== family[slot] &&
            (family[other] === family[target] || family[other] === family[output]),
        )),
    ends: new Set(starts.keys()),
    known: new Set(),
    spread: SPREAD,
    pause,
  });
  /** Water, oxygen and other fluids that so much takes that they are never the point of a route. */
  const utility = (material: number) =>
    fluids.has(material) && !solid.has(material) && popular[material]! >= UTILITY;
  /** Whether the way from an ingredient needs any of some materials, so that it can't do without. */
  const needsAny = (item: number, materials: ReadonlySet<number>) => {
    for (let node = item; node !== target; node = onto[node]!) {
      if (materials.has(family[node]!)) return true;
      const slots = recipes[via[node]!]![2];
      if (slots.some((slot) => members(slot).some((need) => materials.has(family[need]!))))
        return true;
    }
    return false;
  };
  /** The materials that a way goes through, and whether it is about what it starts with. */
  const follow = (start: number) => {
    const own = new Set<number>();
    for (let node = start; node !== target; node = onto[node]!) own.add(family[node]!);
    const known = new Set([start]);
    const through = [family[start]!];
    const besides = new Set<number>();
    let main = true;
    let { stage } = starts.get(start)!;
    let steps = 0;
    let before: number | undefined;
    for (let node = start; node !== target; node = onto[node]!) {
      if (++steps > maxDepth) return;
      const recipe = via[node]!;
      const next = onto[node]!;
      const [, , slots, made] = recipes[recipe]!;
      let carried = 0;
      let heaviest = 0;
      for (const slot of slots)
        if (members(slot).some((item) => known.has(item))) carried += weight[slot]!;
        else if (!containers.has(slot)) {
          heaviest = Math.max(heaviest, weight[slot]!);
          let extra = NEVER;
          for (const item of members(slot)) {
            besides.add(family[item]!);
            extra = Math.min(extra, stages[item]!);
            if (
              !utility(family[item]!) &&
              !relevance.assembles(recipe) &&
              ahead[item]! < ahead[node]! &&
              !needsAny(item, own)
            )
              main = false;
          }
          stage = Math.max(stage, extra);
        }
      main &&= heaviest <= weights.main * carried || relevance.assembles(recipe);
      if (before !== undefined && relevance.invents(next, recipe, before)) main = false;
      const entered = family[next]!;
      if (entered !== through.at(-1)) {
        // Bone makes a tank gauge, but the steel that it is melted to came from elsewhere.
        if (besides.has(entered) || through.includes(entered)) main = false;
        // Nearly every ore gives a little stone dust.
        if (next !== target && relevance.loss(recipe, next) && origins[entered]! >= COMMON)
          main = false;
        through.push(entered);
      }
      for (const item of made.flatMap(members)) known.add(item);
      before = recipe;
    }
    return { through, besides, main, stage };
  };
  interface Found extends NonNullable<ReturnType<typeof follow>> {
    source: ChainSource;
    cost: number;
  }
  const found: Found[] = [];
  /** Those that only help something else along: water washes an ore, but gives no metal. */
  const helpers: Found[] = [];
  const known = new Set<string>();
  let best = Infinity;
  const extraCost = (source: ChainSource, stage: number) =>
    relevance.lateAt(stage) + (isOre(source) || ids[target]!.startsWith('f:') ? 0 : UNLIKELY);
  const candidates = [...starts]
    .map(([node, source]) => ({
      node,
      source,
      cost: ahead[node]! + extraCost(source, source.stage),
    }))
    .filter(({ node, cost }) => cost < Infinity && node !== target)
    .sort((one, other) => one.cost - other.cost);
  for (const { node, source, cost } of candidates) {
    if (cost > best + SPREAD) break;
    const way = follow(node);
    if (!way) continue;
    // Many ores hold the material itself, but those that only give stone dust are all one way.
    const between = way.through.slice(1, -1).join();
    if (between && known.has(between)) continue;
    const helps = !way.main;
    // What has to be brought along can come later than what it starts with.
    const own = ahead[node]! + extraCost(source, way.stage);
    (helps ? helpers : found).push({ ...way, source, cost: own });
    if (helps) continue;
    known.add(between);
    best = Math.min(best, own);
  }
  // Coke and cactus charcoal make steel alike, but none without iron: it comes from the iron.
  const share = new Map<number, number>();
  for (const { through, besides } of found)
    for (const material of new Set([...through.slice(0, -1), ...besides]))
      share.set(material, (share.get(material) ?? 0) + 1);
  const gives = (material: number) =>
    found.filter(({ through }) => through.slice(0, -1).includes(material)).length;
  const essential = [...share]
    .filter(
      ([material, count]) =>
        count >= ESSENTIAL * found.length &&
        !utility(material) &&
        gives(material) >= GIVEN * found.length,
    )
    .map(([material]) => material);
  const whole = essential.length
    ? found.filter(
        ({ through, besides }) =>
          essential.some((material) => through.includes(material)) ||
          !essential.some((material) => besides.has(material)),
      )
    : found;
  // Sugar cane gives an acid, but the metal is in the ore that the acid dissolves.
  const mined = new Set<number>();
  for (const { source, through } of whole)
    if (isOre(source))
      for (const material of through.slice(0, -1)) if (!utility(material)) mined.add(material);
  const own = whole.filter(
    ({ source, through, besides }) =>
      isOre(source) ||
      through.slice(1, -1).some((material) => mined.has(material)) ||
      ![...besides].some((material) => mined.has(material)),
  );
  // What becomes the same thing on the way is spread out.
  const repeats = new Map<number, number>();
  for (const one of own) {
    if (one.through.length < 3) continue;
    const last = one.through.at(-2)!;
    const count = repeats.get(last) ?? 0;
    repeats.set(last, count + 1);
    one.cost += Math.min(count, 4) * weights.repeat;
  }
  own.sort((one, other) => one.cost - other.cost);
  return (own.length ? own : helpers).slice(0, limit).map(({ source }) => source);
}
