import { listAt, Queue, weights, type ChainRelevance } from './chainRelevance';
import type { ChainRecipe } from './recipeChain';

/** How much worse than the best route others may be. Long lines differ by more. */
export const slack = (cost: number) => Math.max(10, cost / 2);

/** What a machine that comes `behind` adds to a route that already needs one that comes `late`. */
export const waits = (late: number, behind: number) =>
  weights.again * behind + (1 - weights.again) * Math.max(0, behind - late);

export interface Ways {
  /** What the cheapest way from each item to the target costs. */
  ahead: Float64Array;
  /** How late the latest machine of that way comes. */
  latest: Float64Array;
  /** The first recipe of that way, and what it gives. */
  via: Int32Array;
  onto: Int32Array;
}

interface AheadOptions {
  /** Where a way may start. The search only goes on past them if there is a spread. */
  ends: ReadonlySet<number>;
  /** What is there anyway, and costs nothing as an ingredient. */
  known: ReadonlySet<number>;
  /** Leaves out every other item. */
  allowed?: (item: number) => boolean;
  /** Whether an ingredient of a recipe has no part in what it gives. */
  idle?: (recipe: number, slot: number, output: number) => boolean;
  /** How much worse than the best start others may be. */
  spread?: number;
  pause: () => Promise<void>;
}

/** The cheapest way from every item to the target, as if nothing on the way were known. */
export async function waysTo(
  relevance: ChainRelevance,
  recipes: readonly ChainRecipe[],
  target: number,
  { ends, known, allowed, idle, spread, pause }: AheadOptions,
): Promise<Ways> {
  const { weight, burden, hub, family } = relevance;
  const { members, groupsOf, producers } = relevance.links;
  const ahead = new Float64Array(family.length).fill(Infinity);
  const latest = new Float64Array(family.length);
  const via = new Int32Array(family.length).fill(-1);
  const onto = new Int32Array(family.length).fill(-1);
  const queue = new Queue();
  const done = new Uint8Array(family.length);
  let enough = Infinity;
  ahead[target] = 0;
  queue.push(target, 0);
  let toll = 0;
  let entered = 0;
  let late = 0;
  const visit = (node: number, from: number, base: number) => {
    for (const recipe of listAt(producers, from)) {
      if (base && relevance.dissolves(recipe)) continue;
      const slots = recipes[recipe]![2];
      const loss = relevance.loss(recipe, from);
      let heavy = 0;
      let loads = 0;
      for (const slot of slots)
        if (!known.has(slot)) {
          heavy += weight[slot]!;
          loads += burden[slot]!;
        }
      const behind = relevance.behind(recipe);
      const wait = waits(late, behind);
      for (const slot of slots) {
        if (idle?.(recipe, slot, from)) continue;
        const there = known.has(slot);
        const own = weight[slot]!;
        const cost =
          base +
          loss +
          (family[slot] === entered ? 0 : toll) +
          wait +
          relevance.effortOf(
            own,
            there ? heavy : heavy - own,
            there ? loads : loads - burden[slot]!,
          );
        for (const item of members(slot))
          if (cost < ahead[item]! && (!allowed || ends.has(item) || allowed(item))) {
            ahead[item] = cost;
            latest[item] = Math.max(late, behind);
            via[item] = recipe;
            onto[item] = node;
            const end = ends.has(item);
            if (!end || spread !== undefined) queue.push(item, cost);
            if (end) enough = Math.min(enough, cost + (spread ?? slack(cost) + 4));
          }
      }
    }
  };
  let count = 0;
  while (queue.size && queue.score <= enough) {
    const node = queue.pop();
    if (done[node]) continue;
    done[node] = 1;
    const base = ahead[node]!;
    toll = node === target ? 0 : hub[node]!;
    entered = family[node]!;
    late = latest[node]!;
    visit(node, node, base);
    for (const group of listAt(groupsOf, node)) visit(node, group, base);
    if (++count % 512 === 0) await pause();
  }
  return { ahead, latest, via, onto };
}

/** How many steps each item is away from the target at least, with 255 for those out of reach. */
export async function hopsTo(
  relevance: ChainRelevance,
  recipes: readonly ChainRecipe[],
  target: number,
  maxDepth: number,
  pause: () => Promise<void>,
): Promise<Uint8Array> {
  const { members, groupsOf, producers } = relevance.links;
  const hops = new Uint8Array(relevance.family.length).fill(255);
  const queue: number[] = [];
  const reach = (node: number, distance: number) => {
    for (const item of members(node))
      if (hops[item] === 255) {
        hops[item] = distance;
        queue.push(item);
      }
  };
  reach(target, 0);
  for (let head = 0; head < queue.length; head++) {
    const node = queue[head]!;
    const next = hops[node]! + 1;
    if (next > maxDepth) break;
    const visit = (from: number) => {
      for (const recipe of listAt(producers, from))
        if (node === target || !relevance.dissolves(recipe))
          for (const input of recipes[recipe]![2]) reach(input, next);
    };
    visit(node);
    for (const group of listAt(groupsOf, node)) visit(group);
    if (head % 1024 === 0) await pause();
  }
  return hops;
}
