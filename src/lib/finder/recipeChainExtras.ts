import { listAt, Queue } from './chainLists';
import { pauses } from './chainPause';
import { rankRoutes, type FoundRoute, type ShownStep } from './chainRanking';
import { FAR_FETCHED, machineName, weights, type ChainRelevance } from './chainRelevance';
import { RouteTools } from './chainRoute';
import type { ChainGraph, ChainPath, ChainProgress, ChainReference } from './recipeChain';
import { hopsTo, laterWaysTo, slack, waits, wayFrom, waysTo } from './recipeChainAhead';
import { passageOf } from './recipeChainPassage';
import type { ChainLine } from './chainSourceWays';

/** How many of the lines that keep to purpose-made items a search looks for. */
const LINES = 5;
/** How many steps a route has before one of them is pointed out. */
const LONG = 3;

/** The end of a partial route. The steps before it are found through `before`. */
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
  const { members, groupsOf, consumers } = relevance.links;
  const { weight, hub, family, uses, containers, filled } = relevance;
  const nodes = inputs.flatMap((id) => lookup.get(id) ?? []);
  const tools = new RouteTools(
    graph,
    relevance,
    nodes.flatMap(members),
    inputs.length > 1,
    maxDepth,
  );
  const { seeds } = tools;
  // Crushed ore is still what the start is, though nothing turns it back into raw ore.
  const whole = relevance.whole;
  const startMaterials = new Set([...seeds].map((item) => whole[item]!));
  let visited = 0;
  const report = () => onProgress?.({ visited, recipes: tools.work });
  const pause = pauses(signal, report);

  async function solve(target: number) {
    const middle = through === undefined ? undefined : lookup.get(through);
    // Whatever makes it gets there anyway.
    const passage =
      middle === undefined || middle === target
        ? undefined
        : passageOf(relevance, recipes, middle, [...seeds, target]);
    /** Where the lists for a way keep an item. */
    const at = (node: number, passed: boolean) => (passed ? node : node + family.length);
    const hops = await hopsTo(relevance, target, maxDepth, pause, passage);
    const found: FoundRoute[] = [];
    const seen = new Set<string>();
    const ways = new Set<string>();
    let limited = false;
    /** Adds a route, unless another one goes the same way or a step of it is for nothing. */
    const add = (plain: { steps: number[]; cost: number }, nodes: number[], line = false) => {
      const route = [tools.completed(plain), plain].find(
        ({ steps }) => !tools.idles(steps, target),
      );
      const way = route && tools.way(route.steps, target);
      if (!route || ways.has(way!)) return false;
      ways.add(way!);
      found.push({ ...route, nodes, stops: nodes.map((node) => family[node]!), line });
      return true;
    };
    /** Whether an item is hardly good for anything but the line that it belongs to. */
    const purposeMade = (item: number) =>
      relevance.purposeMade(item) ||
      passage?.forms[item] === 1 ||
      family[item] === family[target] ||
      startMaterials.has(whole[item]!);

    /** Finds the cheapest routes, through anything or only through what a line makes for itself. */
    const explore = async (allowed?: (item: number) => boolean) => {
      const options = { ends: seeds, known: seeds, allowed, passage, pause };
      const { ahead, latest } = await waysTo(relevance, target, options);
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
      /** The routes that brought only a side ingredient, which don't keep out the line itself. */
      const asides = new Map<number, number>();
      const expanded = new Set<string>();
      const before = visited;
      const most = 4000 * Math.max(1, routeLimit / 10);
      let lines = 0;
      let best = Infinity;
      while (frontier.size) {
        // An odd route costs a longer search, but says more than none.
        const enough = allowed ? 1000 : found.length ? most : most * 3;
        if (
          (allowed ? lines >= LINES : ways.size >= routeLimit * 6) ||
          frontier.score > best + slack(best) ||
          visited - before >= enough
        ) {
          limited ||= !allowed;
          break;
        }
        const label = labels[frontier.pop()]!;
        const steps: number[] = [];
        const nodes: number[] = [];
        for (let one: Label | undefined = label; one; one = one.before) {
          if (one.recipe !== undefined) steps.unshift(one.recipe);
          nodes.unshift(one.node);
        }
        const stock = tools.stock();
        let recovered = false;
        for (const [index, recipe] of steps.entries()) {
          for (const slot of tools.borrowedAt(steps, index, stock)) {
            stock.borrow(slot);
            recovered ||= tools.becomes(slot, label.node);
          }
          stock.make(recipes[recipe]![3]);
        }
        // An ingredient given up again carries nothing of the start.
        if (recovered) continue;
        if (label.node === target) {
          const key = steps.join();
          if (seen.has(key)) continue;
          seen.add(key);
          if (!allowed) best = Math.min(best, label.cost);
          const line = nodes.every(purposeMade) && relevance.isLine(nodes, startMaterials);
          if (add({ steps, cost: label.cost }, nodes, line) && line) {
            lines++;
            if (allowed) best = Math.min(best, label.cost);
          }
          continue;
        }
        const place = at(label.node, label.passed);
        const signature = `${place}:${label.way}`;
        if (expanded.has(signature)) continue;
        expanded.add(signature);
        const count = pops.get(place) ?? 0;
        const aside = asides.get(place) ?? 0;
        if (count >= routeLimit * 3 || (label.aside && aside >= routeLimit)) {
          limited = true;
          continue;
        }
        pops.set(place, count + 1);
        if (label.aside) asides.set(place, aside + 1);
        visited++;
        if (visited % 16 === 0) await pause();
        const nextBest = new Map<string, Label>();
        const { known, borrowed } = stock;
        for (const from of [label.node, ...listAt(groupsOf, label.node)])
          for (const recipe of listAt(consumers, from)) {
            tools.work++;
            if (steps.includes(recipe)) continue;
            const [, , slots, made] = recipes[recipe]!;
            const pass = label.passed || !passage ? 0 : passage.toll(recipe, label.node);
            const passed = pass < Infinity;
            const length = label.length + 1;
            const open = made.filter((node) => {
              const place = at(node, passed);
              return (
                ahead[place]! < Infinity && !known.has(node) && length + hops[place]! <= maxDepth
              );
            });
            if (!open.length) continue;
            const { carried, heavy, loads, extras } = stock.weigh(slots);
            const behind = relevance.behind(recipe);
            const plain =
              label.cost +
              (passed ? pass : 0) +
              waits(label.late, behind) +
              relevance.effortOf(carried, heavy, loads);
            // A cell that the route made only carries what is filled into it.
            const carries = slots.every(
              (slot) => !known.has(slot) || (containers.has(slot) && !seeds.has(slot)),
            );
            for (const node of open) {
              if (
                (borrowed.has(node) || extras.some((slot) => members(slot).includes(node))) &&
                !tools.gained(steps, recipe).includes(node)
              )
                continue;
              if (node !== target && relevance.dissolves(recipe)) continue;
              const trick =
                (carries && node !== target && filled.has(node)) ||
                relevance.tricks(label.node, node, recipe, label.recipe);
              const toll = node === target || family[from] === family[node] ? 0 : hub[node]!;
              // Of two forms that cost the same, the one that more recipes take.
              const cost =
                plain +
                relevance.loss(recipe, node) +
                toll +
                (trick ? weights.trick : 0) +
                0.1 / (1 + uses[node]!);
              const needs = tools.materials(extras);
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
        for (const next of nextBest.values()) push(next);
      }
    };
    await explore();
    await explore(purposeMade);

    // What only comes late in the game may have a later machine for it, which is no detour then.
    const isLater = relevance.laterFor(target);
    const laterMachine = (steps: readonly number[]) => {
      const turn = isLater && relevance.turnOf(steps, target, whole);
      return turn !== undefined && isLater!(turn) ? relevance.machine(turn) : undefined;
    };
    if (isLater && found.length) {
      const options = { ends: seeds, known: seeds, passage, pause };
      const later = await laterWaysTo(relevance, target, isLater, options);
      const costOf = (seed: number) => later.ahead[at(seed, !passage)]!;
      const start = [...seeds].reduce((one, other) => (costOf(other) < costOf(one) ? other : one));
      if (costOf(start) < Infinity) {
        const { steps, nodes } = wayFrom(later, start, target, passage);
        if (steps.length <= maxDepth && laterMachine(steps))
          add({ steps, cost: costOf(start) }, nodes);
      }
    }
    /** The steps of the route that comes first, whatever it costs. */
    let lead: number[] | undefined;
    if (line) {
      const whole = tools.completed(line);
      const route = tools.idles(whole.steps, target) ? line : whole;
      const way = tools.way(route.steps, target);
      let same = found.find(({ steps }) => tools.way(steps, target) === way);
      if (!same) {
        const stops = line.nodes.map((node) => family[node]!);
        same = { ...route, nodes: line.nodes, stops, line: false };
        found.push(same);
      }
      // The other one may do a step in a bigger machine, which the step offers anyway.
      lead = same.steps = route.steps;
    }
    report();
    // A machine that comes late is no detour.
    const farFetched =
      found.length > 0 &&
      found.every(({ steps, cost }) => relevance.detour(steps, cost) >= FAR_FETCHED);
    const options = { target, routeLimit, lead, passage, laterMachine };
    const { routes, methods, left } = rankRoutes(graph, relevance, tools, found, options);
    return { routes, methods, limited: limited || left, farFetched };
  }

  /** A route as the page takes it, with the recipes that can do each step in other machines. */
  function referencesOf(route: readonly ShownStep[], target: number): ChainReference[] {
    const at = (index: number) => {
      const [shard, record] = recipes[index]!;
      return { shardId: graph.shards[shard]!, record };
    };
    // Two steps need no hint about which of them matters.
    const steps = route.map(({ recipe }) => recipe);
    const key = route.length < LONG ? undefined : relevance.keyStep(steps, target);
    const stock = tools.stock();
    return route.map(({ recipe, machines }) => {
      const alsoIn = [...machines]
        .map(([machine, index]) => {
          const carried = tools.carriedBy(index, stock).map((item) => graph.ids[item]!);
          return {
            machine: machineName(machine),
            ...at(index),
            ...(carried.length && { carried }),
          };
        })
        .sort((one, other) => (one.machine < other.machine ? -1 : 1));
      stock.make(recipes[recipe]![3]);
      return {
        ...at(recipe),
        ...(alsoIn.length && { alsoIn }),
        ...(recipe === key && { key: true as const }),
      };
    });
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
    const [steps, ...alternatives] = routes.map((route) => referencesOf(route, target));
    paths.push(
      steps
        ? { targetId, status: 'found', steps, alternatives, methods, limited, farFetched }
        : { targetId, status: limited ? 'search-limit' : 'not-found', steps: [] },
    );
  }
  return paths;
}
