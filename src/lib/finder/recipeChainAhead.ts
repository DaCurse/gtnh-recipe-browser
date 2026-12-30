import { listAt, Queue, weights, type ChainRelevance } from './chainRelevance';
import type { ChainRecipe } from './recipeChain';
import type { Passage } from './recipeChainPassage';

/** How much worse than the best route others may be. Long lines differ by more. */
export const slack = (cost: number) => Math.max(10, cost / 2);

/** What a machine that comes `behind` adds to a route that already needs one that comes `late`. */
export const waits = (late: number, behind: number) =>
  weights.again * behind + (1 - weights.again) * Math.max(0, behind - late);

/**
 * With something to go through, each list has every item twice. The second half, after as many as
 * there are items, is for ways that still have to go through it.
 */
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
  /** What a way has to go through. */
  passage?: Passage;
  pause: () => Promise<void>;
}

/** The cheapest way from every item to the target, as if nothing on the way were known. */
export async function waysTo(
  relevance: ChainRelevance,
  recipes: readonly ChainRecipe[],
  target: number,
  { ends, known, allowed, idle, spread, passage, pause }: AheadOptions,
): Promise<Ways> {
  const { weight, burden, hub, family } = relevance;
  const { members, groupsOf, producers } = relevance.links;
  const count = family.length;
  const size = passage ? 2 * count : count;
  const ahead = new Float64Array(size).fill(Infinity);
  const latest = new Float64Array(size);
  const via = new Int32Array(size).fill(-1);
  const onto = new Int32Array(size).fill(-1);
  const queue = new Queue();
  const done = new Uint8Array(size);
  let enough = Infinity;
  ahead[target] = 0;
  queue.push(target, 0);
  let toll = 0;
  let entered = 0;
  let late = 0;
  /** The place of what is visited in the lists, and what to add for an item in the same half. */
  let place = target;
  let half = 0;
  const reach = (item: number, own: number, cost: number, recipe: number, behind: number) => {
    const at = item + own;
    if (cost >= ahead[at]! || (own && item === target)) return;
    ahead[at] = cost;
    latest[at] = Math.max(late, behind);
    via[at] = recipe;
    onto[at] = place;
    const end = ends.has(item);
    if (!end || spread !== undefined) queue.push(at, cost);
    if (end && (own || !passage)) enough = Math.min(enough, cost + (spread ?? slack(cost) + 4));
  };
  const visit = (from: number, base: number) => {
    const next = base ? onto[place]! % count : -1;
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
      const wait =
        waits(late, behind) + (next >= 0 && relevance.swaps(recipe, next) ? weights.trick : 0);
      for (const slot of slots) {
        if (idle?.(recipe, slot, from)) continue;
        const there = known.has(slot);
        const own = weight[slot]!;
        const plain =
          base +
          loss +
          wait +
          relevance.effortOf(
            own,
            there ? heavy : heavy - own,
            there ? loads : loads - burden[slot]!,
          );
        for (const item of members(slot))
          if (!allowed || ends.has(item) || allowed(item)) {
            // A plate of steel or refined iron comes from steel without a change of material.
            const cost = plain + (family[item] === entered ? 0 : toll);
            reach(item, half, cost, recipe, behind);
            if (passage && !half)
              reach(item, count, cost + passage.toll(recipe, item), recipe, behind);
          }
      }
    }
  };
  let visited = 0;
  while (queue.size && queue.score <= enough) {
    place = queue.pop();
    if (done[place]) continue;
    done[place] = 1;
    half = place < count ? 0 : count;
    const node = place - half;
    const base = ahead[place]!;
    toll = node === target ? 0 : hub[node]!;
    entered = family[node]!;
    late = latest[place]!;
    visit(node, base);
    for (const group of listAt(groupsOf, node)) visit(group, base);
    if (++visited % 512 === 0) await pause();
  }
  return { ahead, latest, via, onto };
}

/**
 * How many steps each item is away from the target at least, with 255 for those out of reach. As in
 * `Ways`, the second half is for those that still have to go through something.
 */
export async function hopsTo(
  relevance: ChainRelevance,
  recipes: readonly ChainRecipe[],
  target: number,
  maxDepth: number,
  pause: () => Promise<void>,
  passage?: Passage,
): Promise<Uint8Array> {
  const { members, groupsOf, producers } = relevance.links;
  const count = relevance.family.length;
  const hops = new Uint8Array(passage ? 2 * count : count).fill(255);
  const queue: number[] = [];
  const reach = (place: number, distance: number) => {
    if (hops[place] !== 255) return;
    hops[place] = distance;
    queue.push(place);
  };
  for (const item of members(target)) reach(item, 0);
  for (let head = 0; head < queue.length; head++) {
    const place = queue[head]!;
    const half = place < count ? 0 : count;
    const node = place - half;
    const next = hops[place]! + 1;
    if (next > maxDepth) break;
    const visit = (from: number) => {
      for (const recipe of listAt(producers, from))
        if (node === target || !relevance.dissolves(recipe))
          for (const item of recipes[recipe]![2].flatMap(members)) {
            reach(item + half, next);
            if (passage && !half && passage.toll(recipe, item) < Infinity)
              reach(item + count, next);
          }
    };
    visit(node);
    for (const group of listAt(groupsOf, node)) visit(group);
    if (head % 1024 === 0) await pause();
  }
  return hops;
}
