import { FAR_FETCHED, listAt, Queue, weights, type ChainRelevance } from './chainRelevance';
import type { ChainGraph, ChainPath, ChainProgress } from './recipeChain';

/** The end of a partial route. The steps before it are found through `before`. */
interface Label {
  node: number;
  before?: Label;
  recipe?: number;
  length: number;
  cost: number;
  /** The materials so far, without the forms that each of them took. */
  way: string;
}

export interface ExtrasOptions {
  inputs: string[];
  outputs: string[];
  maxDepth: number;
  routeLimit: number;
  signal?: AbortSignal;
  onProgress?: (progress: ChainProgress) => void;
}

export async function searchWithExtras(
  graph: ChainGraph,
  relevance: ChainRelevance,
  lookup: ReadonlyMap<string, number>,
  { inputs, outputs, maxDepth, routeLimit, signal, onProgress }: ExtrasOptions,
): Promise<ChainPath[]> {
  const { recipes } = graph;
  const { members, groupsOf, consumers, producers, processors } = relevance.links;
  const { weight, burden, hub, family, uses } = relevance;
  /** Adds an item, with the groups it can stand in for. */
  const add = (available: Set<number>, item: number) => {
    if (available.has(item)) return;
    available.add(item);
    for (const group of listAt(groupsOf, item)) available.add(group);
  };
  const seeds = new Set<number>();
  for (const id of inputs) {
    const node = lookup.get(id);
    if (node !== undefined) for (const item of members(node)) add(seeds, item);
  }
  const starts = inputs.length;
  let work = 0;
  let visited = 0;
  let paused = performance.now();
  const pause = async () => {
    if (signal?.aborted) throw new DOMException('Search cancelled', 'AbortError');
    if (performance.now() - paused < 30) return;
    onProgress?.({ visited, recipes: work });
    await new Promise((resolve) => setTimeout(resolve, 0));
    paused = performance.now();
    if (signal?.aborted) throw new DOMException('Search cancelled', 'AbortError');
  };

  async function solve(
    target: number,
  ): Promise<{ routes: number[][]; limited: boolean; farFetched: boolean }> {
    // The cheapest way from every item to the target, as if nothing on the way were known.
    const ahead = new Float64Array(graph.ids.length).fill(Infinity);
    const hops = new Uint8Array(graph.ids.length).fill(255);
    {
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
    }
    {
      const queue = new Queue();
      const done = new Uint8Array(graph.ids.length);
      const slack = 14;
      let enough = Infinity;
      ahead[target] = 0;
      queue.push(target, 0);
      let toll = 0;
      let entered = 0;
      const visit = (from: number, base: number) => {
        for (const recipe of listAt(producers, from)) {
          if (base && relevance.dissolves(recipe)) continue;
          const slots = recipes[recipe]![2];
          const loss = relevance.loss(recipe, from);
          let heavy = 0;
          let loads = 0;
          for (const slot of slots)
            if (!seeds.has(slot)) {
              heavy += weight[slot]!;
              loads += burden[slot]!;
            }
          for (const slot of slots) {
            const known = seeds.has(slot);
            const own = weight[slot]!;
            const cost =
              base +
              loss +
              (family[slot] === entered ? 0 : toll) +
              relevance.step(
                recipe,
                own,
                known ? heavy : heavy - own,
                known ? loads : loads - burden[slot]!,
              );
            for (const item of members(slot))
              if (cost < ahead[item]!) {
                ahead[item] = cost;
                if (!seeds.has(item)) queue.push(item, cost);
                else enough = Math.min(enough, cost + slack);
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
        visit(node, base);
        for (const group of listAt(groupsOf, node)) visit(group, base);
        if (++count % 512 === 0) await pause();
      }
    }

    const labels: Label[] = [];
    const frontier = new Queue();
    const push = (label: Label) => {
      labels.push(label);
      frontier.push(labels.length - 1, label.cost + ahead[label.node]!);
    };
    for (const node of seeds)
      if (ahead[node]! < Infinity) push({ node, length: 0, cost: 0, way: `${family[node]!}` });
    const pops = new Map<number, number>();
    const perNode = routeLimit * 3;
    const wanted = routeLimit * 6;
    const found: Array<{ steps: number[]; stops: number[]; cost: number }> = [];
    const seen = new Set<string>();
    const expanded = new Set<string>();
    /** How many routes each way has, which differ in the forms that the materials take. */
    const ways = new Map<string, number>();
    const processedLimit = 4000 * Math.max(1, routeLimit / 10);
    /** An odd route costs a longer search, but says more than none. */
    const emptyLimit = processedLimit * 3;
    let limited = false;
    let best = Infinity;
    while (frontier.size) {
      if (ways.size >= wanted || frontier.score > best + 10) {
        limited = true;
        break;
      }
      if (visited >= (found.length ? processedLimit : emptyLimit)) {
        limited = true;
        break;
      }
      const label = labels[frontier.pop()]!;
      const steps: number[] = [];
      const stops: number[] = [];
      for (let at: Label | undefined = label; at; at = at.before) {
        if (at.recipe !== undefined) steps.unshift(at.recipe);
        stops.unshift(at.node);
      }
      const known = new Set(seeds);
      const borrowed = new Set<number>();
      let recovered = false;
      for (const recipe of steps) {
        const [, , slots, made] = recipes[recipe]!;
        for (const slot of slots)
          if (!known.has(slot)) {
            for (const item of members(slot)) add(borrowed, item);
            recovered ||= has(simpleProducts(slot), label.node);
          }
        for (const output of made)
          for (const item of members(output)) if (!borrowed.has(item)) add(known, item);
      }
      // An ingredient given up again carries nothing of the start.
      if (recovered) continue;
      if (label.node === target) {
        const key = steps.join();
        if (seen.has(key)) continue;
        seen.add(key);
        const forms = ways.get(label.way) ?? 0;
        if (forms >= routeLimit) continue;
        ways.set(label.way, forms + 1);
        best = Math.min(best, label.cost);
        const plain = { steps, cost: label.cost };
        const route = [completed(plain), plain].find(
          (option) => !hasIdleStep(option.steps, target),
        );
        if (route) found.push({ ...route, stops: stops.map((stop) => family[stop]!) });
        continue;
      }
      const signature = `${label.node}:${label.way}`;
      if (expanded.has(signature)) continue;
      expanded.add(signature);
      const count = pops.get(label.node) ?? 0;
      if (count >= perNode) {
        limited = true;
        continue;
      }
      pops.set(label.node, count + 1);
      visited++;
      if (visited % 16 === 0) await pause();
      const nextBest = new Map<string, Label>();
      for (const from of [label.node, ...listAt(groupsOf, label.node)])
        for (const recipe of listAt(consumers, from)) {
          work++;
          if (steps.includes(recipe)) continue;
          const [, , slots, made] = recipes[recipe]!;
          if (!made.some((output) => members(output).some((node) => ahead[node]! < Infinity)))
            continue;
          const recycled = label.recipe !== undefined && relevance.recycles(recipe, label.recipe);
          let carried = 0;
          let heavy = 0;
          let loads = 0;
          const extras: number[] = [];
          for (const slot of slots)
            if (known.has(slot)) carried += weight[slot]!;
            else {
              heavy += weight[slot]!;
              extras.push(slot);
              // One more use of something that is there anyway adds nothing.
              if (!borrowed.has(slot)) loads += burden[slot]!;
            }
          const plain = label.cost + relevance.step(recipe, carried, heavy, loads);
          const length = label.length + 1;
          for (const output of made) {
            const loss = relevance.loss(recipe, output);
            for (const node of members(output)) {
              if (ahead[node] === Infinity || known.has(node) || borrowed.has(node)) continue;
              if (extras.some((slot) => slot === node || members(slot).includes(node))) continue;
              if (length + hops[node]! > maxDepth) continue;
              if (node !== target && relevance.dissolves(recipe)) continue;
              if (recycled && family[node] !== family[label.node]) continue;
              const toll = node === target || family[from] === family[node] ? 0 : hub[node]!;
              // Of two forms that cost the same, the one that more recipes take.
              const cost = plain + loss + toll + 0.1 / (1 + uses[node]!);
              const needs = extras
                .map((slot) => family[slot]!)
                .sort((one, other) => one - other)
                .join('+');
              const key = `${node}:${needs}`;
              const other = nextBest.get(key);
              if (other && other.cost <= cost) continue;
              nextBest.set(key, {
                node,
                before: label,
                recipe,
                length,
                cost,
                way:
                  family[node] === family[label.node] && !extras.length
                    ? label.way
                    : `${label.way}>${needs}=${family[node]!}`,
              });
            }
          }
        }
      for (const next of nextBest.values()) push(next);
    }
    onProgress?.({ visited, recipes: work });
    const farFetched = found.length > 0 && found.every(({ cost }) => cost >= FAR_FETCHED);
    // Different ways first, then the same way with another recipe in a step or with a detour.
    const routes: number[][] = [];
    const pool = found.map((route) => ({ ...route, variantOf: -1 }));
    const chosen: Array<ReadonlySet<number>> = [];
    const known = new Set(pool.map(({ steps }) => steps.join()));
    /** The start and the target, which all routes share. */
    const ends = 2;
    /** How many variants of each chosen way were shown. */
    const repeats: number[] = [];
    const alike = ({ stops, variantOf }: (typeof pool)[number]) => {
      if (variantOf >= 0) return 1;
      const materials = new Set(stops);
      const between = materials.size - ends;
      let most = 0;
      for (const other of chosen) {
        const shared = [...other].filter((stop) => materials.has(stop)).length;
        // It goes through everything that the other does, and then some.
        if (shared === other.size && (other.size !== ends || !between)) return 1;
        const size = Math.max(between, other.size - ends);
        if (size) most = Math.max(most, (shared - ends) / size);
      }
      return most;
    };
    while (pool.length && routes.length < routeLimit) {
      let pick = 0;
      let lowest = Infinity;
      pool.forEach((route, index) => {
        const score =
          route.cost +
          weights.diverse * alike(route) +
          weights.repeat * (repeats[route.variantOf] ?? 0);
        if (score < lowest) {
          lowest = score;
          pick = index;
        }
      });
      const [route] = pool.splice(pick, 1);
      routes.push(route!.steps);
      let way = route!.variantOf;
      if (way >= 0) repeats[way]!++;
      else {
        way = chosen.push(new Set(route!.stops)) - 1;
        repeats.push(0);
      }
      for (const { steps, cost } of variants(route!, target)) {
        if (known.has(steps.join())) continue;
        known.add(steps.join());
        pool.push({ steps, cost, stops: route!.stops, variantOf: way });
      }
    }
    limited ||= pool.length > 0;
    return { routes, limited, farFetched };
  }

  /** The route with one of its steps done by another recipe. */
  function variants<Route extends { steps: number[]; cost: number }>(
    route: Route,
    target: number,
  ): Route[] {
    const known = new Set(seeds);
    const result: Route[] = [];
    route.steps.forEach((own, index) => {
      const later = route.steps.slice(index + 1);
      const used = recipes[own]![3].flatMap(members).filter(
        (item) =>
          item === target ||
          (!known.has(item) &&
            later.some((next) => recipes[next]![2].some((slot) => members(slot).includes(item)))),
      );
      const cost = (recipe: number) => {
        let carried = 0;
        let heavy = 0;
        let loads = 0;
        for (const slot of recipes[recipe]![2])
          if (known.has(slot)) carried += weight[slot]!;
          else {
            heavy += weight[slot]!;
            loads += burden[slot]!;
          }
        let loss = 0;
        for (const output of recipes[recipe]![3])
          if (used.some((node) => node === output || members(output).includes(node)))
            loss = Math.max(loss, relevance.loss(recipe, output));
        return carried ? relevance.step(recipe, carried, heavy, loads) + loss : Infinity;
      };
      const [item] = used;
      if (item !== undefined)
        for (const maker of [item, ...listAt(groupsOf, item)])
          for (const recipe of listAt(producers, maker)) {
            const made = recipes[recipe]![3].flatMap(members);
            if (route.steps.includes(recipe) || !used.every((node) => made.includes(node)))
              continue;
            const steps = [...route.steps.slice(0, index), recipe, ...later];
            const total = route.cost + cost(recipe) - cost(own);
            if (total < Infinity && !hasIdleStep(steps, target) && !givesBack(steps, target))
              result.push({ ...route, steps, cost: total });
          }
      for (const output of recipes[own]![3]) for (const made of members(output)) add(known, made);
    });
    return result;
  }

  /** Whether the route goes on with something that an ingredient borrowed before gives alone. */
  function givesBack(steps: readonly number[], target: number): boolean {
    const known = new Set(seeds);
    const extras: number[] = [];
    return steps.some((recipe, index) => {
      const [, , slots, made] = recipes[recipe]!;
      extras.push(...slots.filter((slot) => !known.has(slot)));
      const next = steps[index + 1];
      const goesOn = (item: number) =>
        next === undefined
          ? item === target
          : recipes[next]![2].some((slot) => members(slot).includes(item));
      const items = made.flatMap(members).filter((item) => !known.has(item));
      for (const item of items) add(known, item);
      return items.some(
        (item) => goesOn(item) && extras.some((slot) => has(simpleProducts(slot), item)),
      );
    });
  }

  /** Whether a step makes nothing that a later one takes, or the target is there before the end. */
  function hasIdleStep(steps: readonly number[], target: number): boolean {
    const maker = new Map<number, number>();
    const needed = new Set<number>([steps.length - 1]);
    for (const [index, recipe] of steps.entries()) {
      const [, , slots, made] = recipes[recipe]!;
      if (index < steps.length - 1 && made.some((output) => members(output).includes(target)))
        return true;
      for (const slot of slots) {
        if (seeds.has(slot)) continue;
        const item = members(slot).find((item) => maker.has(item));
        if (item !== undefined) needed.add(maker.get(item)!);
      }
      for (const output of made)
        for (const item of members(output)) if (!maker.has(item)) maker.set(item, index);
    }
    return needed.size < steps.length;
  }

  /** The route with ingredients made from what it already has where that beats borrowing them. */
  function completed(route: { steps: number[]; cost: number }) {
    const known = new Set(seeds);
    const borrowed = new Set<number>();
    const steps: number[] = [];
    let { cost } = route;
    const take = (recipe: number) => {
      steps.push(recipe);
      const [, , slots, made] = recipes[recipe]!;
      for (const slot of slots)
        if (!known.has(slot)) for (const item of members(slot)) add(borrowed, item);
      for (const item of made.flatMap(members)) if (!borrowed.has(item)) add(known, item);
    };
    route.steps.forEach((recipe, index) => {
      const slots = recipes[recipe]![2];
      const total = slots.reduce((sum, slot) => sum + weight[slot]!, 0);
      const later = route.steps.slice(index);
      for (const slot of slots) {
        if (known.has(slot) || borrowed.has(slot)) continue;
        const supply = supplied(slot, known, borrowed, [...steps, ...later]);
        const saved = burden[slot]! + Math.log2(total / (total - weight[slot]!));
        const room = steps.length + later.length + (supply?.steps.length ?? 0) <= maxDepth;
        if (!supply || !room || supply.worth > saved) continue;
        supply.steps.forEach(take);
        cost += supply.cost - saved;
      }
      take(recipe);
    });
    return { steps, cost };
  }

  interface Supply {
    steps: number[];
    cost: number;
    /** The cost to compare with borrowing it. */
    worth: number;
  }
  /** How to make a missing ingredient from what the route already has. */
  function supplied(
    slot: number,
    known: ReadonlySet<number>,
    borrowed: ReadonlySet<number>,
    steps: readonly number[],
  ): Supply | null {
    const reached = new Map<number, number>();
    let layer = members(slot).filter((item) => !borrowed.has(item));
    const chain = (item: number): number[] => {
      const result: number[] = [];
      for (let at = item; reached.has(at);) {
        const recipe = reached.get(at)!;
        result.push(recipe);
        at = parents.get(at)!;
      }
      return result;
    };
    const parents = new Map<number, number>();
    const seen = new Set(layer);
    for (let depth = 0; depth < 3 && layer.length; depth++) {
      const next: number[] = [];
      for (const item of layer)
        for (const [recipe, from] of shapings(item)) {
          if (seen.has(from) || steps.includes(recipe)) continue;
          seen.add(from);
          reached.set(from, recipe);
          parents.set(from, item);
          if (known.has(from)) {
            const made = chain(from);
            const cost = made.reduce((sum, step) => sum + relevance.step(step, 1, 0, 0), 0);
            return { steps: made, cost: cost * 0.5, worth: 0 };
          }
          if (!borrowed.has(from)) next.push(from);
        }
      layer = next;
    }
    let best: Supply | null = null;
    for (const { recipe, item, cost: least } of makings(slot)) {
      if (best && least - weights.idle >= best.worth) break;
      work++;
      const slots = recipes[recipe]![2];
      if (!slots.some((input) => known.has(input)) || steps.includes(recipe)) continue;
      const extras = slots.filter((input) => !known.has(input));
      if (extras.some((input) => has(simpleProducts(input), item))) continue;
      let carried = 0;
      let heavy = 0;
      let loads = 0;
      for (const input of slots)
        if (known.has(input)) carried += weight[input]!;
        else {
          heavy += weight[input]!;
          if (!borrowed.has(input)) loads += burden[input]!;
        }
      // Better to use everything that the player starts with, and what steps made on the side.
      const idle = slots.some(
        (input) =>
          known.has(input) &&
          (starts > 1 || !seeds.has(input)) &&
          !steps.some((step) => recipes[step]![2].includes(input)),
      );
      const cost = relevance.step(recipe, carried, heavy, loads);
      const worth = cost - (idle ? weights.idle : 0);
      if (!best || worth < best.worth) best = { steps: [recipe], cost, worth };
    }
    return best;
  }
  const made = new Map<number, Array<{ recipe: number; item: number; cost: number }>>();
  /** The recipes that make an ingredient, those that ask the least first. */
  function makings(slot: number) {
    let result = made.get(slot);
    if (!result) {
      result = [];
      for (const item of members(slot))
        for (const maker of [item, ...listAt(groupsOf, item)])
          for (const recipe of listAt(producers, maker)) {
            if (relevance.dissolves(recipe)) continue;
            const slots = recipes[recipe]![2];
            const loads = slots.map((input) => burden[input]!);
            // At least one of its inputs has to be there.
            const cost = relevance.step(
              recipe,
              1,
              0,
              loads.reduce((sum, load) => sum + load, 0) - Math.max(...loads),
            );
            result.push({ recipe, item, cost });
          }
      result.sort((one, other) => one.cost - other.cost);
      made.set(slot, result);
    }
    return result;
  }
  const shapes = new Map<number, Array<[recipe: number, from: number]>>();
  /** Recipes that make an item from another form of the same material. */
  function shapings(item: number) {
    let result = shapes.get(item);
    if (!result) {
      result = [];
      for (const maker of [item, ...listAt(groupsOf, item)])
        for (const recipe of listAt(producers, maker)) {
          const slots = recipes[recipe]![2];
          if (slots.length !== 1) continue;
          for (const from of members(slots[0]!))
            if (family[from] === family[item] && from !== item) result.push([recipe, from]);
        }
      result.sort(
        (one, other) => relevance.step(one[0], 1, 0, 0) - relevance.step(other[0], 1, 0, 0),
      );
      shapes.set(item, result);
    }
    return result;
  }

  const has = (bits: Uint8Array, item: number) => (bits[item >> 3]! & (1 << (item & 7))) !== 0;
  const given = new Map<number, Uint8Array>();
  /** Everything that an ingredient becomes through recipes with a single consumed input, as bits. */
  function simpleProducts(slot: number): Uint8Array {
    let result = given.get(slot);
    if (!result) {
      result = new Uint8Array((graph.ids.length >> 3) + 1);
      const queue: number[] = [];
      const mark = (item: number) => (result![item >> 3]! |= 1 << (item & 7));
      const reach = (item: number) => {
        if (has(result!, item)) return;
        mark(item);
        queue.push(item);
      };
      members(slot).forEach(reach);
      for (const item of queue)
        for (const recipe of listAt(processors, item)) {
          const made = recipes[recipe]![3];
          const poured = made.find(
            (output) => graph.ids[output]!.startsWith('f:') && family[output] === family[item],
          );
          for (const output of made)
            for (const next of members(output))
              // The emptied cell comes back too, but what it holds next is something else.
              if (poured === undefined || output === poured) reach(next);
              else mark(next);
        }
      given.set(slot, result);
    }
    return result;
  }

  const paths: ChainPath[] = [];
  for (const targetId of outputs) {
    const target = lookup.get(targetId);
    if (target === undefined) {
      paths.push({ targetId, status: 'not-found', steps: [] });
      continue;
    }
    if (seeds.has(target)) {
      paths.push({ targetId, status: 'found', steps: [] });
      continue;
    }
    visited = 0;
    const { routes, limited, farFetched } = await solve(target);
    const references = routes.map((route) =>
      route.map((recipe) => {
        const [shard, record] = recipes[recipe]!;
        return { shardId: graph.shards[shard]!, record };
      }),
    );
    paths.push(
      references.length
        ? {
            targetId,
            status: 'found',
            steps: references[0]!,
            alternatives: references.slice(1),
            limited,
            farFetched,
          }
        : { targetId, status: limited ? 'search-limit' : 'not-found', steps: [] },
    );
  }
  return paths;
}
