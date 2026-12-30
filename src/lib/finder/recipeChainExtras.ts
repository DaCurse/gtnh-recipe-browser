import { hopsTo, slack, waits, waysTo } from './recipeChainAhead';
import { ChainMethods, methodMaterials } from './chainMethods';
import {
  FAR_FETCHED,
  listAt,
  machineName,
  Queue,
  weights,
  type ChainRelevance,
} from './chainRelevance';
import type { ChainGraph, ChainMethod, ChainPath, ChainProgress } from './recipeChain';
import { passageOf } from './recipeChainPassage';
import type { ChainLine } from './recipeChainSources';

const sorted = (nodes: ReadonlySet<number>) =>
  [...nodes].sort((one, other) => one - other).join('+');

/** The end of a partial route. The steps before it are found through `before`. */
/** The start and the target, which all routes share. */
const ENDS = 2;
/** How many of the lines that keep to such items a search looks for. */
const LINES = 5;
/** How many steps a route has before one of them is pointed out. */
const LONG = 3;
/** How many methods are shown for each ten routes asked for, and how many variations of one. */
const METHODS = 6;
const VARIATIONS = 10;
interface Label {
  node: number;
  before?: Label;
  recipe?: number;
  length: number;
  cost: number;
  /** How late the latest machine comes. */
  late: number;
  /** The materials so far, without the forms that each of them took. */
  way: string;
  /** What the last recipe mostly takes came from outside. */
  aside?: boolean;
  /** Whether it went through what it has to. */
  passed: boolean;
}

interface ShownStep {
  recipe: number;
  /** The recipe that can take its place in each other machine. */
  machines: Map<string, number>;
}

export interface ExtrasOptions {
  inputs: string[];
  outputs: string[];
  /** What each route goes through on its way. */
  through?: string;
  maxDepth: number;
  routeLimit: number;
  /** The route that comes first, if it is known. */
  line?: ChainLine;
  signal?: AbortSignal;
  onProgress?: (progress: ChainProgress) => void;
}

export async function searchWithExtras(
  graph: ChainGraph,
  relevance: ChainRelevance,
  lookup: ReadonlyMap<string, number>,
  { inputs, outputs, through, maxDepth, routeLimit, line, signal, onProgress }: ExtrasOptions,
): Promise<ChainPath[]> {
  const { recipes } = graph;
  const { members, groupsOf, consumers, producers, processors } = relevance.links;
  const { weight, burden, hub, family, uses, containers, filled } = relevance;
  /** The materials of some ingredients. A cell only holds one. */
  const materials = (slots: readonly number[]) =>
    sorted(new Set(slots.filter((slot) => !containers.has(slot)).map((slot) => family[slot]!)));
  const inputsOf = (recipe: number) => recipes[recipe]![2].flatMap(members);
  /** Adds an item, with the groups it can stand in for. */
  const add = (available: Set<number>, item: number) => {
    if (available.has(item)) return;
    available.add(item);
    for (const group of listAt(groupsOf, item)) available.add(group);
  };
  /** What two recipes give more of than the first one takes, by their numbers. */
  const gains = new Map<string, Set<number>>();
  for (const [item, first, last] of graph.gains ?? []) {
    const pair = `${first},${last}`;
    if (gains.has(pair)) gains.get(pair)!.add(item);
    else gains.set(pair, new Set([item]));
  }
  const gainers = new Set(graph.gains?.map(([, first]) => first));
  /**
   * Whether the steps make more of an ingredient than the one at `index` takes. The rest comes from
   * what it was put together with, so the ingredient is more than borrowed.
   */
  const multiplies = (steps: readonly number[], index: number, slot: number) =>
    gainers.has(steps[index]!) &&
    steps.some((last, at) => {
      const more = at >= index ? gains.get(`${steps[index]},${last}`) : undefined;
      return more !== undefined && members(slot).some((item) => more.has(item));
    });
  const seeds = new Set<number>();
  for (const id of inputs) {
    const node = lookup.get(id);
    if (node !== undefined) for (const item of members(node)) add(seeds, item);
  }
  let methodFamily: Uint32Array | undefined;
  const starts = inputs.length;
  const startFamilies = new Set([...seeds].map((item) => family[item]!));
  // Crushed ore is still what the start is, though nothing turns it back into raw ore.
  const oreMaterials = relevance.materials();
  const startMaterials = new Set([...seeds].map((item) => oreMaterials[item]!));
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

  async function solve(target: number): Promise<{
    routes: ShownStep[][];
    methods: ChainMethod[];
    limited: boolean;
    farFetched: boolean;
  }> {
    const middle = through === undefined ? undefined : lookup.get(through);
    // Whatever makes it gets there anyway.
    const passage =
      middle === undefined || middle === target
        ? undefined
        : passageOf(relevance, recipes, middle, [...seeds, target]);
    /** Where the lists for a way keep an item. */
    const at = (node: number, passed: boolean) => (passed ? node : node + family.length);
    const hops = await hopsTo(relevance, recipes, target, maxDepth, pause, passage);
    const found: Array<{
      steps: number[];
      nodes: number[];
      stops: number[];
      cost: number;
      line: boolean;
    }> = [];
    const seen = new Set<string>();
    const ways = new Set<string>();
    let limited = false;
    /** Whether an item is hardly good for anything but the line that it belongs to. */
    const purposeMade = (item: number) =>
      relevance.purposeMade(item) ||
      passage?.forms[item] === 1 ||
      family[item] === family[target] ||
      startMaterials.has(oreMaterials[item]!);

    /** Finds the cheapest routes, through anything or only through what a line makes for itself. */
    const explore = async (allowed?: (item: number) => boolean) => {
      const { ahead, latest } = await waysTo(relevance, recipes, target, {
        ends: seeds,
        known: seeds,
        allowed,
        passage,
        pause,
      });

      const labels: Label[] = [];
      const frontier = new Queue();
      const push = (label: Label) => {
        labels.push(label);
        // The latest machine of both halves counts once.
        const place = at(label.node, label.passed);
        const twice = (1 - weights.again) * Math.min(label.late, latest[place]!);
        frontier.push(labels.length - 1, label.cost + ahead[place]! - twice);
      };
      for (const node of seeds)
        if (ahead[at(node, !passage)]! < Infinity)
          push({ node, length: 0, cost: 0, late: 0, way: `${family[node]!}`, passed: !passage });
      const pops = new Map<number, number>();
      const perNode = routeLimit * 3;
      /** The routes that brought only a side ingredient, which don't keep out the line itself. */
      const asides = new Map<number, number>();
      const wanted = routeLimit * 6;
      let lines = 0;
      const before = visited;
      const expanded = new Set<string>();
      const processedLimit = 4000 * Math.max(1, routeLimit / 10);
      /** An odd route costs a longer search, but says more than none. */
      const emptyLimit = processedLimit * 3;
      let best = Infinity;
      while (frontier.size) {
        if (
          (allowed ? lines >= LINES : ways.size >= wanted) ||
          frontier.score > best + slack(best)
        ) {
          limited ||= !allowed;
          break;
        }
        if (visited - before >= (allowed ? 1000 : found.length ? processedLimit : emptyLimit)) {
          limited ||= !allowed;
          break;
        }
        const label = labels[frontier.pop()]!;
        const steps: number[] = [];
        const stops: number[] = [];
        for (let one: Label | undefined = label; one; one = one.before) {
          if (one.recipe !== undefined) steps.unshift(one.recipe);
          stops.unshift(one.node);
        }
        const known = new Set(seeds);
        const borrowed = new Set<number>();
        let recovered = false;
        for (const [index, recipe] of steps.entries()) {
          const [, , slots, made] = recipes[recipe]!;
          for (const slot of slots)
            if (!known.has(slot) && !multiplies(steps, index, slot)) {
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
          if (!allowed) best = Math.min(best, label.cost);
          const plain = { steps, cost: label.cost };
          const route = [completed(plain), plain].find(
            (option) => !hasIdleStep(option.steps, target),
          );
          if (!route) continue;
          const way = method(route.steps, target);
          if (ways.has(way)) continue;
          const materials = stops.map((stop) => family[stop]!);
          const line = stops.every(purposeMade) && relevance.isLine(stops, startMaterials);
          if (line) {
            lines++;
            if (allowed) best = Math.min(best, label.cost);
          }
          ways.add(way);
          found.push({
            ...route,
            nodes: stops,
            stops: materials,
            line,
          });
          continue;
        }
        const place = at(label.node, label.passed);
        const signature = `${place}:${label.way}`;
        if (expanded.has(signature)) continue;
        expanded.add(signature);
        const count = pops.get(place) ?? 0;
        const aside = asides.get(place) ?? 0;
        if (count >= perNode || (label.aside && aside >= routeLimit)) {
          limited = true;
          continue;
        }
        pops.set(place, count + 1);
        if (label.aside) asides.set(place, aside + 1);
        visited++;
        if (visited % 16 === 0) await pause();
        const nextBest = new Map<string, Label>();
        for (const from of [label.node, ...listAt(groupsOf, label.node)])
          for (const recipe of listAt(consumers, from)) {
            work++;
            if (steps.includes(recipe)) continue;
            const more = [...steps, recipe].flatMap((step) =>
              gainers.has(step) ? [...(gains.get(`${step},${recipe}`) ?? [])] : [],
            );
            const [, , slots, made] = recipes[recipe]!;
            const pass = label.passed || !passage ? 0 : passage.toll(recipe, label.node);
            const passed = pass < Infinity;
            if (
              !made.some((output) =>
                members(output).some((node) => ahead[at(node, passed)]! < Infinity),
              )
            )
              continue;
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
            const behind = relevance.behind(recipe);
            const plain =
              label.cost +
              (passed ? pass : 0) +
              waits(label.late, behind) +
              relevance.effortOf(carried, heavy, loads);
            const length = label.length + 1;
            // A cell that the route made only carries what is filled into it.
            const carries = slots.every(
              (slot) => !known.has(slot) || (containers.has(slot) && !seeds.has(slot)),
            );
            for (const output of made) {
              const loss = relevance.loss(recipe, output);
              for (const node of members(output)) {
                if (ahead[at(node, passed)] === Infinity || known.has(node)) continue;
                if (
                  !more.includes(node) &&
                  (borrowed.has(node) ||
                    extras.some((slot) => slot === node || members(slot).includes(node)))
                )
                  continue;
                if (length + hops[at(node, passed)]! > maxDepth) continue;
                if (node !== target && relevance.dissolves(recipe)) continue;
                const trick =
                  (carries && node !== target && filled.has(node)) ||
                  (label.recipe !== undefined &&
                    (relevance.undoes(label.node, node, recipe, label.recipe) ||
                      relevance.swaps(label.recipe, node)));
                const toll = node === target || family[from] === family[node] ? 0 : hub[node]!;
                // Of two forms that cost the same, the one that more recipes take.
                const cost =
                  plain + loss + toll + (trick ? weights.trick : 0) + 0.1 / (1 + uses[node]!);
                const needs = materials(extras);
                // The cell is told apart here: what it holds next can rule out one of the two.
                const key = `${at(node, passed)}:${needs}:${extras.some((slot) => containers.has(slot))}`;
                const other = nextBest.get(key);
                if (other && other.cost <= cost) continue;
                nextBest.set(key, {
                  node,
                  before: label,
                  aside: extras.some((slot) => weight[slot]! > weights.main * carried),
                  recipe,
                  length,
                  cost,
                  late: Math.max(label.late, behind),
                  passed,
                  way:
                    family[node] === family[label.node]
                      ? label.way
                      : `${label.way}>${needs}=${family[node]!}`,
                });
              }
            }
          }
        for (const next of nextBest.values()) push(next);
      }
    };
    await explore();
    await explore(purposeMade);
    // What only comes late in the game may have a later machine for it, which is no detour then.
    const isLater = relevance.laterFor(target);
    /** The later machine that a route turns something into the target's material with. */
    const laterMachine = (steps: readonly number[]) => {
      const turn = isLater && relevance.turnOf(steps, target, oreMaterials);
      return turn !== undefined && isLater!(turn) ? relevance.machine(turn) : undefined;
    };
    if (isLater && found.length) {
      const { ahead, via, onto } = await waysTo(relevance, recipes, target, {
        ends: seeds,
        known: seeds,
        idle: (recipe, slot, output) =>
          family[output] === family[target] && family[slot] !== family[target] && !isLater(recipe),
        passage,
        pause,
      });
      const start = [...seeds].reduce((one, other) =>
        ahead[at(other, !passage)]! < ahead[at(one, !passage)]! ? other : one,
      );
      if (ahead[at(start, !passage)]! < Infinity) {
        const steps: number[] = [];
        const nodes = [start];
        for (let place = at(start, !passage); place !== target; place = onto[place]!) {
          steps.push(via[place]!);
          nodes.push(onto[place]! % family.length);
        }
        const plain = { steps, cost: ahead[at(start, !passage)]! };
        const route = [completed(plain), plain].find((one) => !hasIdleStep(one.steps, target));
        const way = route && method(route.steps, target);
        if (route && steps.length <= maxDepth && laterMachine(steps) && !ways.has(way!)) {
          ways.add(way!);
          found.push({ ...route, nodes, stops: nodes.map((node) => family[node]!), line: false });
        }
      }
    }
    /** The steps of the route that comes first, whatever it costs. */
    let lead: number[] | undefined;
    if (line) {
      const whole = completed(line);
      const route = hasIdleStep(whole.steps, target) ? line : whole;
      const way = method(route.steps, target);
      let same = found.find(({ steps }) => method(steps, target) === way);
      if (!same) {
        const stops = line.nodes.map((node) => family[node]!);
        same = { steps: route.steps, cost: route.cost, nodes: line.nodes, stops, line: false };
        found.push(same);
        ways.add(way);
      }
      // The other one may do a step in a bigger machine, which the step offers anyway.
      lead = same.steps = route.steps;
    }
    onProgress?.({ visited, recipes: work });
    const farFetched =
      found.length > 0 &&
      found.every(
        // A machine that comes late is no detour.
        ({ steps, cost }) => cost - relevance.lateness(steps) >= FAR_FETCHED,
      );
    // Different ways first, then the same way with another recipe in a step or with a detour.
    const routes: ShownStep[][] = [];
    const pool = found.map((route) => ({ ...route, variantOf: -1 }));
    // Where one route borrows its main ingredient and another one makes it, the whole line is first.
    // A line that the pack was built around is worth a look even if there are shorter ways.
    pool.sort((one, other) => one.cost - other.cost);
    const built = pool.find(({ line }) => line);
    if (built && built.cost <= pool[0]!.cost * weights.longer)
      built.cost = Math.min(built.cost, pool[0]!.cost + weights.line);
    const mains = new Map(pool.map((route) => [route, borrowedMains(route.steps)]));
    const whole = pool.filter((route) => !mains.get(route)!.size);
    for (const part of pool) {
      const line = whole.find(({ stops }) =>
        stops.slice(1, -1).some((stop) => mains.get(part)!.has(stop)),
      );
      if (!line || line.cost < part.cost) continue;
      line.cost = part.cost;
      part.cost += 0.5;
    }
    // Beside a way that needs the start, one that could do without waits until more are asked for.
    const needless = pool.filter(({ stops }) => relevance.needless(stops, startFamilies));
    const needed = Math.min(
      ...pool.filter((route) => !needless.includes(route)).map(({ cost }) => cost),
    );
    for (const route of needless)
      if (needed <= route.cost + weights.terrain)
        route.cost = Math.max(route.cost, needed) + weights.behind;
    const methods = new ChainMethods<(typeof pool)[number]>(
      graph.ids,
      (methodFamily ??= methodMaterials(graph.ids, family)),
      ({ nodes, steps }) => {
        const taken = new Set(steps.flatMap(inputsOf));
        const made = steps.flatMap((step) => recipes[step]![3].flatMap(members));
        return {
          nodes,
          uses: made.filter((item) => taken.has(item)),
          mains: borrowedMains(steps),
          apart: laterMachine(steps),
        };
      },
    );
    const share = routeLimit / 10;
    /** Whether a method has all the variations that it gets, or no other method gets in. */
    const full = (route: (typeof pool)[number]) => {
      const method = methods.of(route);
      return method
        ? method.routes.length >= VARIATIONS * share
        : methods.found.length >= METHODS * share;
    };
    const chosen: Array<ReadonlySet<number>> = [];
    /** How many variants of each chosen way were shown. */
    const repeats: number[] = [];
    /**
     * The way that a route repeats with one other material on the way, such as a fuel that is
     * cracked lightly instead of severely.
     */
    const repeated = ({ stops, variantOf }: (typeof pool)[number]) => {
      if (variantOf >= 0) return variantOf;
      const materials = [...new Set(stops)];
      return chosen.findIndex((other) => {
        if (other.size !== materials.length || other.size < ENDS + 2) return false;
        return [...other].filter((stop, index) => stop !== materials[index]).length === 1;
      });
    };
    const alike = ({ stops, variantOf }: (typeof pool)[number]) => {
      if (variantOf >= 0) return 1;
      const materials = new Set(stops);
      const between = materials.size - ENDS;
      let most = 0;
      for (const other of chosen) {
        const shared = [...other].filter((stop) => materials.has(stop)).length;
        // It goes through everything that the other does, and then some.
        if (shared === other.size && (other.size !== ENDS || !between)) return 1;
        const size = Math.max(between, other.size - ENDS);
        if (size) most = Math.max(most, (shared - ENDS) / size);
      }
      return most;
    };
    let first = Infinity;
    const costs: number[] = [];
    const detour = ({ cost, steps }: { cost: number; steps: readonly number[] }) =>
      cost - relevance.lateness(steps);
    const direct = Math.min(...pool.map(detour));
    /** Whether a route is only so costly as its machine comes late, and the first one with it. */
    const special = (route: (typeof pool)[number]) =>
      !!laterMachine(route.steps) && !methods.of(route) && detour(route) <= direct + weights.behind;
    // A method that is clearly worse than the first one waits until more are asked for.
    const tooFar = (route: (typeof pool)[number], score: number) =>
      share <= 1 && score > relevance.methodLimit(first) && !methods.of(route) && !special(route);
    while (pool.length) {
      let pick = -1;
      let lowest = Infinity;
      pool.forEach((route, index) => {
        if (full(route)) return;
        const way = repeated(route);
        const score =
          route.cost +
          (way < 0
            ? weights.diverse * alike(route)
            : weights.diverse + weights.repeat * repeats[way]!);
        if (score < lowest && !tooFar(route, score)) {
          lowest = score;
          pick = index;
        }
      });
      if (lead && !routes.length) {
        pick = pool.findIndex(({ steps }) => steps === lead);
        lowest = pool[pick]!.cost;
      }
      if (pick < 0) break;
      first = Math.min(first, lowest);
      if (lowest >= first + weights.behind * share && !special(pool[pick]!)) break;
      const [route] = pool.splice(pick, 1);
      const shown = route!.steps.map((recipe): ShownStep => ({ recipe, machines: new Map() }));
      methods.add(route!, routes.length);
      routes.push(shown);
      costs.push(route!.cost);
      const own = method(route!.steps, target);
      let way = repeated(route!);
      if (way >= 0) repeats[way]!++;
      else {
        way = chosen.push(new Set(route!.stops)) - 1;
        repeats.push(0);
      }
      const offer = (recipe: number, index: number) => {
        const step = shown[index]!;
        const machine = relevance.machine(recipe);
        if (
          machine &&
          machine !== relevance.machine(step.recipe) &&
          !step.machines.has(machine) &&
          !relevance.outgrown(recipe, step.recipe)
        )
          step.machines.set(machine, recipe);
      };
      for (const { steps, cost } of variants(route!, target)) {
        const other = method(steps, target);
        if (other === own) steps.forEach(offer);
        if (ways.has(other) || passage?.passes(steps, seeds) === false) continue;
        ways.add(other);
        pool.push({ ...route!, steps, cost, line: false, variantOf: way });
      }
      route!.steps.forEach((_, index) => {
        for (const recipe of twins(route!.steps, index, target)) offer(recipe, index);
      });
    }
    limited ||= pool.length > 0;
    const names = methods.names();
    // Of the variations of a method, one that a player gets to sooner stands before a late shortcut.
    const latest = (index: number) =>
      Math.max(...routes[index]!.map(({ recipe }) => relevance.stageOf(recipe)));
    for (const { routes: own } of methods.found) {
      const [shortcut] = own as [number];
      const near = own.filter((index) => costs[index]! <= relevance.methodLimit(costs[shortcut]!));
      const soonest = Math.min(...near.map(latest));
      if (!relevance.isLate(latest(shortcut)) || latest(shortcut) <= soonest) continue;
      const sooner = near.find((index) => latest(index) === soonest)!;
      [routes[shortcut], routes[sooner]] = [routes[sooner]!, routes[shortcut]!];
    }
    return {
      routes,
      methods: methods.found.map(({ first: { nodes }, routes: own }, index) => {
        const steps = routes[own[0]!]!.map(({ recipe }) => recipe);
        const turn = relevance.turnOf(steps, target) ?? steps.at(-1)!;
        // With nothing in between, it goes by what the machine takes.
        const taken = new Set(inputsOf(turn));
        const name = names[index] ?? nodes.findLast((node) => taken.has(node)) ?? nodes[0]!;
        return {
          through: graph.ids[relevance.bare(name)]!,
          machine: relevance.machine(turn) || undefined,
          routes: own,
        };
      }),
      limited,
      farFetched,
    };
  }

  /**
   * What a route goes through and takes from outside. Routes that share it differ in their machines
   * or in a detour, such as a dust that becomes a rod and a dust again.
   */
  function method(steps: readonly number[], target: number): string {
    const known = new Map([...seeds].map((item) => [item, family[item]!]));
    const later = steps.map((_, index) => new Set(steps.slice(index + 1).flatMap(inputsOf)));
    const turns: Array<[from: string, needs: string, to: string]> = [];
    steps.forEach((recipe, index) => {
      const [, , slots, made] = recipes[recipe]!;
      const from = new Set<number>();
      const extras: number[] = [];
      for (const slot of slots) {
        const item = members(slot).find((item) => known.has(item));
        if (item === undefined) extras.push(slot);
        else if (!containers.has(item)) from.add(known.get(item)!);
      }
      const items = made.flatMap(members);
      const uses = items.filter((item) => item === target || later[index]!.has(item));
      const to = new Set(uses.filter((item) => !known.has(item)).map((item) => family[item]!));
      for (const item of items) if (!known.has(item)) known.set(item, family[item]!);
      const needs = materials(extras);
      for (const material of from) to.delete(material);
      // Cutting a block into plates takes water, but the plates are no other way.
      if (from.size && !to.size) return;
      const [start, end] = [`${sorted(from)}`, `${sorted(to)}`];
      const last = turns.at(-1);
      // Out and back again, such as a long rod that is only made to be melted.
      if (last && !last[1] && !needs && last[0] === end && last[2] === start) turns.pop();
      else turns.push([start, `${needs}`, end]);
    });
    return turns.map(([from, needs, to]) => `${from}+${needs}=${to}`).join('>');
  }

  /** The ingredients of a recipe that the route has too, but in cells or out of them. */
  function carriedBy(recipe: number, known: ReadonlySet<number>): { carried?: string[] } {
    const carried = recipes[recipe]![2].filter((slot) => !known.has(slot) && !containers.has(slot))
      .flatMap((slot) =>
        members(slot).filter((item) =>
          relevance.carriers(relevance.bare(item)).some((form) => known.has(form)),
        ),
      )
      .map((item) => graph.ids[item]!);
    return carried.length ? { carried } : {};
  }

  /** Whether two ingredients can be the same thing, in a cell or not. */
  function same(one: number, other: number): boolean {
    const items = new Set(members(one).map((item) => relevance.bare(item)));
    return members(other).some((item) => items.has(relevance.bare(item)));
  }

  /**
   * The recipes that do a step of a route in another machine with the same ingredients, where one may
   * take a fluid as it is and the other one in cells. Filling and emptying those is no step of its own.
   */
  function twins(steps: readonly number[], index: number, target: number): number[] {
    const own = recipes[steps[index]!]!;
    const needs = (recipe: number) => recipes[recipe]![2].filter((slot) => !containers.has(slot));
    const later = new Set(steps.slice(index + 1).flatMap(inputsOf));
    const used = own[3].flatMap(members).filter((item) => item === target || later.has(item));
    const [item] = used;
    if (item === undefined) return [];
    const taken = needs(steps[index]!);
    return relevance
      .carriers(relevance.bare(item))
      .flatMap((form) => [form, ...listAt(groupsOf, form)])
      .flatMap((maker) => [...listAt(producers, maker)])
      .filter((recipe) => {
        const slots = needs(recipe);
        const made = recipes[recipe]![3];
        return (
          slots.length === taken.length &&
          slots.every((slot) => taken.some((other) => same(slot, other))) &&
          taken.every((slot) => slots.some((other) => same(slot, other))) &&
          used.every((need) =>
            made.some((output) =>
              need === target ? members(output).includes(need) : same(output, need),
            ),
          )
        );
      });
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
        return carried ? relevance.effortOf(carried, heavy, loads) + loss : Infinity;
      };
      const [item] = used;
      if (item !== undefined)
        for (const maker of [item, ...listAt(groupsOf, item)])
          for (const recipe of listAt(producers, maker)) {
            const made = recipes[recipe]![3].flatMap(members);
            if (route.steps.includes(recipe) || !used.every((node) => made.includes(node)))
              continue;
            const steps = [...route.steps.slice(0, index), recipe, ...later];
            const total =
              route.cost +
              cost(recipe) -
              cost(own) +
              relevance.lateness(steps) -
              relevance.lateness(route.steps);
            if (total < Infinity && !hasIdleStep(steps, target) && !givesBack(steps, target))
              result.push({ ...route, steps, cost: total });
          }
      for (const output of recipes[own]![3]) for (const made of members(output)) add(known, made);
    });
    return result;
  }

  /** The materials from outside that a step is mostly made of, next to what the route brings. */
  function borrowedMains(steps: readonly number[]): Set<number> {
    const known = new Set(seeds);
    const mains = new Set<number>();
    for (const recipe of steps) {
      const [, , slots, made] = recipes[recipe]!;
      const carried = slots.reduce((sum, slot) => sum + (known.has(slot) ? weight[slot]! : 0), 0);
      for (const slot of slots)
        if (!known.has(slot) && weight[slot]! > weights.main * carried)
          for (const item of members(slot)) mains.add(family[item]!);
      for (const item of made.flatMap(members)) add(known, item);
    }
    return mains;
  }

  /** Whether the route goes on with something that an ingredient borrowed before gives alone. */
  function givesBack(steps: readonly number[], target: number): boolean {
    const known = new Set(seeds);
    const extras: number[] = [];
    return steps.some((recipe, index) => {
      const [, , slots, made] = recipes[recipe]!;
      extras.push(...slots.filter((slot) => !known.has(slot) && !multiplies(steps, index, slot)));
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
    const take = (recipe: number, later: readonly number[] = []) => {
      steps.push(recipe);
      const [, , slots, made] = recipes[recipe]!;
      for (const slot of slots)
        if (!known.has(slot) && !multiplies([recipe, ...later], 0, slot))
          for (const item of members(slot)) add(borrowed, item);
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
        for (const step of supply.steps) take(step);
        cost += supply.cost - saved;
      }
      take(recipe, later);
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
    if (target === undefined || (through !== undefined && !lookup.has(through))) {
      paths.push({ targetId, status: 'not-found', steps: [] });
      continue;
    }
    if (seeds.has(target)) {
      paths.push({ targetId, status: 'found', steps: [] });
      continue;
    }
    visited = 0;
    const { routes, methods, limited, farFetched } = await solve(target);
    const references = routes.map((route) => {
      // Two steps need no hint about which of them matters.
      const key =
        route.length < LONG
          ? undefined
          : relevance.keyStep(
              route.map(({ recipe }) => recipe),
              target,
            );
      const known = new Set(seeds);
      return route.map(({ recipe, machines }) => {
        const at = (index: number) => {
          const [shard, record] = recipes[index]!;
          return { shardId: graph.shards[shard]!, record };
        };
        const alsoIn = [...machines]
          .map(([machine, index]) => ({
            machine: machineName(machine),
            ...at(index),
            ...carriedBy(index, known),
          }))
          .sort((one, other) => (one.machine < other.machine ? -1 : 1));
        for (const item of recipes[recipe]![3].flatMap(members)) add(known, item);
        return {
          ...at(recipe),
          ...(alsoIn.length ? { alsoIn } : {}),
          ...(recipe === key ? { key: true as const } : {}),
        };
      });
    });
    paths.push(
      references.length
        ? {
            targetId,
            status: 'found',
            steps: references[0]!,
            alternatives: references.slice(1),
            methods,
            limited,
            farFetched,
          }
        : { targetId, status: limited ? 'search-limit' : 'not-found', steps: [] },
    );
  }
  return paths;
}
