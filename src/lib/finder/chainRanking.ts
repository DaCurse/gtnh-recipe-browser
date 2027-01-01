import { ChainMethods, type Method } from './chainMethods';
import { weights, type ChainRelevance } from './chainRelevance';
import type { RouteTools } from './chainRoute';
import type { ChainGraph, ChainMethod } from './recipeChain';
import type { Passage } from './recipeChainPassage';

/** The start and the target, which all routes share. */
const ENDS = 2;
/** How many methods are shown for each ten routes asked for, and how many variations of one. */
const METHODS = 6;
const VARIATIONS = 10;

/** A route that a search found. */
export interface FoundRoute {
  steps: number[];
  /** What it goes through, from the start to the target, and the materials of that. */
  nodes: number[];
  stops: number[];
  cost: number;
  /** Whether it goes only through what is made for it. */
  line: boolean;
}

export interface ShownStep {
  recipe: number;
  /** The recipe that can take its place in each other machine. */
  machines: Map<string, number>;
}

interface Candidate extends FoundRoute {
  /** The chosen way that it does with another recipe, or -1. */
  variantOf: number;
}

interface RankingOptions {
  target: number;
  routeLimit: number;
  /** The steps of the route that comes first, whatever it costs. */
  lead?: readonly number[];
  passage?: Passage;
  /** The later machine that a route turns something into the target's material with. */
  laterMachine: (steps: readonly number[]) => string | undefined;
}

/** Puts together what a player gets to see: different ways first, then variations of them. */
export function rankRoutes(
  graph: ChainGraph,
  relevance: ChainRelevance,
  tools: RouteTools,
  found: readonly FoundRoute[],
  { target, routeLimit, lead, passage, laterMachine }: RankingOptions,
): { routes: ShownStep[][]; methods: ChainMethod[]; left: boolean } {
  const { recipes, ids } = graph;
  const { family } = relevance;
  const startMaterials = new Set([...tools.seeds].map((item) => family[item]!));
  /** How many times ten routes were asked for. */
  const share = routeLimit / 10;
  const pool = found.map((route): Candidate => ({ ...route, variantOf: -1 }));
  pool.sort((one, other) => one.cost - other.cost);
  preferWhole(pool, relevance, tools, startMaterials);

  const ways = new Set(found.map(({ steps }) => tools.way(steps, target)));
  const methods = new ChainMethods<Candidate>(
    relevance.staged,
    (node) => relevance.named.get(node)?.stage === true,
    ({ nodes, steps }) => {
      const taken = new Set(steps.flatMap((step) => relevance.inputsOf(step)));
      return {
        nodes,
        uses: steps.flatMap((step) => recipes[step]![3]).filter((item) => taken.has(item)),
        mains: tools.borrowedMains(steps),
        apart: laterMachine(steps),
      };
    },
  );
  /** Whether a method has all the variations that it gets, or no other method gets in. */
  const full = (method: Method | undefined) =>
    method ? method.routes.length >= VARIATIONS * share : methods.found.length >= METHODS * share;
  /** The materials of each chosen way, and how often it was shown again since. */
  const chosen: Array<{ stops: ReadonlySet<number>; repeats: number }> = [];
  /**
   * The way that a route repeats with one other material on the way, such as a fuel that is cracked
   * lightly instead of severely.
   */
  const repeated = ({ stops, variantOf }: Candidate) => {
    if (variantOf >= 0) return variantOf;
    const materials = [...new Set(stops)];
    return chosen.findIndex(({ stops: other }) => {
      if (other.size !== materials.length || other.size < ENDS + 2) return false;
      return [...other].filter((stop, index) => stop !== materials[index]).length === 1;
    });
  };
  /** The largest share of its materials that a route has in common with a chosen one. */
  const alike = ({ stops }: Candidate, known: boolean) => {
    const materials = new Set(stops);
    const between = materials.size - ENDS;
    let most = 0;
    for (const { stops: other } of chosen) {
      const shared = [...other].filter((stop) => materials.has(stop)).length;
      // It goes through everything that the other does, and then some. A new method goes on for long.
      if (known && shared === other.size && (other.size !== ENDS || !between)) return 1;
      const size = Math.max(between, other.size - ENDS);
      if (size) most = Math.max(most, (shared - ENDS) / size);
    }
    return most;
  };
  const scoreOf = (route: Candidate) => {
    const way = repeated(route);
    const again =
      way < 0
        ? weights.diverse * alike(route, !!methods.of(route))
        : weights.diverse + weights.repeat * chosen[way]!.repeats;
    return route.cost + again;
  };
  const detour = ({ cost, steps }: Candidate) => relevance.detour(steps, cost);
  const direct = Math.min(...pool.map(detour));
  /** Whether a route is only so costly as its machine comes late, and the first one with it. */
  const special = (route: Candidate, method: Method | undefined) =>
    !method && !!laterMachine(route.steps) && detour(route) <= direct + weights.behind;

  const routes: ShownStep[][] = [];
  const costs: number[] = [];
  let first = Infinity;
  /** The best route left, unless what is left has to wait until more are asked for. */
  const next = (): Candidate | undefined => {
    if (lead && !routes.length) return pool.find(({ steps }) => steps === lead);
    let best: Candidate | undefined;
    let lowest = Infinity;
    for (const route of pool) {
      const method = methods.of(route);
      if (full(method)) continue;
      const score = scoreOf(route);
      if (score >= lowest) continue;
      if (!special(route, method)) {
        // A method that is clearly worse than the first one waits, and so does what falls far behind.
        // That it shares a part with another one makes it no worse.
        if (share <= 1 && !method && route.cost > relevance.methodLimit(first)) continue;
        if (score >= first + weights.behind * share) continue;
      }
      lowest = score;
      best = route;
    }
    return best;
  };
  for (let route = next(); route; route = next()) {
    first = Math.min(first, routes.length ? scoreOf(route) : route.cost);
    pool.splice(pool.indexOf(route), 1);
    const shown = route.steps.map((recipe): ShownStep => ({ recipe, machines: new Map() }));
    methods.add(route, routes.length);
    routes.push(shown);
    costs.push(route.cost);
    let place = repeated(route);
    if (place >= 0) chosen[place]!.repeats++;
    else place = chosen.push({ stops: new Set(route.stops), repeats: 0 }) - 1;
    const offer = (recipe: number, index: number) => {
      const { recipe: own, machines } = shown[index]!;
      const machine = relevance.machine(recipe);
      if (
        machine &&
        machine !== relevance.machine(own) &&
        !machines.has(machine) &&
        !relevance.outgrown(recipe, own)
      )
        machines.set(machine, recipe);
    };
    const own = tools.way(route.steps, target);
    for (const variant of tools.variants(route, target)) {
      const way = tools.way(variant.steps, target);
      if (way === own) variant.steps.forEach(offer);
      if (ways.has(way) || passage?.passes(variant.steps, tools.seeds) === false) continue;
      ways.add(way);
      pool.push({ ...route, ...variant, line: false, variantOf: place });
    }
    route.steps.forEach((_, index) => {
      for (const recipe of tools.twins(route.steps, index, target)) offer(recipe, index);
    });
  }

  // Of the variations of a method, one that a player gets to sooner stands before a late shortcut.
  const latest = (index: number) => relevance.latestOf(routes[index]!.map(({ recipe }) => recipe));
  for (const { routes: own } of methods.found) {
    const [shortcut] = own as [number];
    const near = own.filter((index) => costs[index]! <= relevance.methodLimit(costs[shortcut]!));
    const soonest = Math.min(...near.map(latest));
    if (!relevance.isLate(latest(shortcut)) || latest(shortcut) <= soonest) continue;
    const sooner = near.find((index) => latest(index) === soonest)!;
    [routes[shortcut], routes[sooner]] = [routes[sooner]!, routes[shortcut]!];
  }
  // The same goes for methods. The route that opens is the first of all.
  if (!lead) {
    const index = relevance.leading(
      methods.found.map(({ routes: [own] }) => ({
        steps: routes[own!]!.map(({ recipe }) => recipe),
        cost: costs[own!]!,
      })),
    );
    if (index) routes.unshift(...routes.splice(methods.lead(index), 1));
  }
  const names = methods.names();
  return {
    routes,
    methods: methods.found.map(({ first: { nodes }, routes: own }, index) => {
      const steps = routes[own[0]!]!.map(({ recipe }) => recipe);
      const turn = relevance.turnOf(steps, target) ?? steps.at(-1)!;
      // With nothing in between, it goes by what the machine takes.
      const taken = new Set(relevance.inputsOf(turn));
      const name = names[index] ?? nodes.findLast((node) => taken.has(node)) ?? nodes[0]!;
      return {
        through: ids[relevance.bare(name)]!,
        machine: relevance.machine(turn) || undefined,
        routes: own,
      };
    }),
    left: pool.length > 0,
  };
}

/** Moves whole routes before those that leave out the point, and useful ones before needless ones. */
function preferWhole(
  pool: Candidate[],
  relevance: ChainRelevance,
  tools: RouteTools,
  startMaterials: ReadonlySet<number>,
) {
  // A line that the pack was built around is worth a look even if there are shorter ways.
  const built = pool.find(({ line }) => line);
  if (built && built.cost <= pool[0]!.cost * weights.longer)
    built.cost = Math.min(built.cost, pool[0]!.cost + weights.line);
  // Where one route borrows its main ingredient and another one makes it, the whole line is first.
  const mains = new Map(pool.map((route) => [route, tools.borrowedMains(route.steps)]));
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
  const needless = new Set(pool.filter(({ stops }) => relevance.needless(stops, startMaterials)));
  const needed = Math.min(...pool.filter((route) => !needless.has(route)).map(({ cost }) => cost));
  for (const route of needless)
    if (needed <= route.cost + weights.terrain)
      route.cost = Math.max(route.cost, needed) + weights.behind;
}
