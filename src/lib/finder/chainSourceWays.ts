import type { AsideWays } from './chainAsides';
import type { Materials } from './chainMaterials';
import { NEVER } from './chainStages';
import { weights, type ChainRelevance } from './chainRelevance';
import type { ChainSource } from './chainSources';
import type { JudgedWay } from './chainWayJudge';
import type { ChainGraph, ChainReference } from './recipeChain';

/** A route as a plain line through the recipes. */
export interface ChainLine {
  /** The recipes in the graph, in order. */
  steps: number[];
  /** What it goes through, from the start to the target. */
  nodes: number[];
  cost: number;
}
export interface ChainStart extends ChainSource {
  /** The way from it that is meant. It may not be its easiest one. */
  line: ChainLine;
  /** The recipe that gives it without taking anything. */
  first?: ChainReference;
}
/** Sources that meet in what the same machine turns into the output's material. */
export interface ChainWay {
  /** The recipe type of that step, unless the output's material is in the source already. */
  machine?: string;
  /** What the step takes. */
  from?: string;
  /** What the step makes, if that is only an ingredient of a later one, and not the output. */
  to?: string;
  /** The item that stands for where the output comes from, if there is nothing else to do. */
  collector?: string;
  /** Whether that is any mob. */
  mobs?: true;
  /** The recipe type of a machine that takes no items. It goes by that if it gives many things. */
  maker?: string;
  sources: ChainStart[];
}

/** How many ways to list, and how many sources of each. */
const WAYS = 12;
const SOURCES = 12;
/** How much worse than the best start others may be. A tier of power more is no reason to hide one. */
export const SPREAD = 18;
/** The share of the ways that need a material which nothing else can replace. */
const ESSENTIAL = 0.8;
/** The share of the ways that have to lead through it. */
const GIVEN = 0.1;

export const isOre = ({ id, places, meteors, asteroid }: ChainSource) =>
  id.startsWith('i:') && (places.length > 0 || !!meteors || !!asteroid);

/** A way from a source that a search found. */
export interface SourceWay extends JudgedWay {
  source: ChainSource;
  cost: number;
}

/** Whether a way only digs the output up on a far planet. That makes no other way a detour. */
export const isAfar = ({ late, nodes }: SourceWay, whole: Materials['whole'], target: number) =>
  late && whole[nodes[0]!] === whole[target];

/** A way that is listed after the others, by when it comes. */
export interface LastWay {
  stage: number;
  way: ChainWay;
}

interface Found {
  graph: ChainGraph;
  relevance: ChainRelevance;
  target: number;
  /** The easiest way from each source, if it needs the source. */
  found: readonly SourceWay[];
  /** Those that only help something else along: water washes an ore, but gives no metal. */
  helpers: readonly SourceWay[];
  /** The lines that the pack has for an ore. */
  lines: readonly SourceWay[];
  /** Ways by another step into the output's material than the easiest ones. */
  others: readonly SourceWay[];
  /** Ways with a machine that comes later than the output does. */
  later: readonly SourceWay[];
  /** Ways that work, but that few players have before one of the others. */
  asides: AsideWays;
  /** Whether the others start with such things too, as nothing dug up leads to the output. */
  instead: boolean;
}

/** Tells the sources of what others need too, and of what only helps them along, from the rest. */
export function pointless(
  found: readonly SourceWay[],
  /** Whether a material is a fluid that is there in any factory. */
  utility: (material: number) => boolean,
) {
  // Coke and cactus charcoal make steel alike, but none without iron: it comes from the iron.
  // Far worse ways don't count for that, however many there are.
  const best = Math.min(...found.map(({ cost }) => cost));
  const close = found.filter(({ cost }) => cost <= best + weights.behind);
  /** The materials that a way comes from. */
  const from = ({ through }: SourceWay) => through.slice(0, -1);
  const count = (materials: (way: SourceWay) => Iterable<number>) => {
    const share = new Map<number, number>();
    for (const way of close)
      for (const material of new Set(materials(way)))
        share.set(material, (share.get(material) ?? 0) + 1);
    return share;
  };
  const given = count(from);
  const common = [...count((way) => [...from(way), ...way.besides])]
    .filter(([material, share]) => share >= ESSENTIAL * close.length && !utility(material))
    .map(([material]) => material);
  const essential = common.filter((material) => (given.get(material) ?? 0) >= GIVEN * close.length);
  return ({ through, besides }: SourceWay) =>
    !common.some((material) => through.includes(material)) &&
    essential.some((material) => besides.has(material));
}

/** Puts the sources together that meet in what the same machine turns into the output's material. */
export function groupWays(all: Found): ChainWay[] {
  const { graph, relevance, target, found, helpers, lines, others, later, asides, instead } = all;
  const { ids } = graph;
  const { whole } = relevance;
  const named = (recipe?: number) => (recipe === undefined ? undefined : relevance.machine(recipe));
  const notable = ({ turn }: { turn?: number }) =>
    turn !== undefined && relevance.notable(turn) ? named(turn) : undefined;
  // The route from a source takes its easiest way, unless the list names the machine of another one.
  const easiest = new Map(helpers.map((one) => [one.source, one]));
  const listed = (found.length ? found : helpers)
    .filter((one) => {
      const first = easiest.get(one.source) ?? one;
      if (notable(one) === notable(first)) return true;
      // One that goes on from what the easiest one ends with is a variation of it, and not listed.
      return (
        !!notable(one) &&
        one.cost <= relevance.methodLimit(first.cost) &&
        !one.through.includes(first.through.at(-2)!)
      );
    })
    .map((one) => ({ ...one, line: false }));
  const told = [
    ...listed.map((one) => ({ ...one, rank: 0 })),
    ...others.map((one) => ({ ...one, line: false, rank: 0 })),
    ...lines.map((one) => ({ ...one, line: true, rank: 0 })),
    ...later.map((one) => ({ ...one, line: true, rank: 1 })),
  ].map((one) => {
    const turn = relevance.turnOf(one.steps, target, whole);
    const from = turn === undefined ? undefined : one.nodes[one.steps.lastIndexOf(turn)]!;
    const machine = named(relevance.keyStep(one.steps, target));
    // An ore that has the output's material, or only something with it in it, stands for itself.
    const alone =
      from === undefined ||
      (!machine && whole[from] === whole[one.nodes[0]!]) ||
      (!!one.source.aside && from === one.nodes[0]);
    const built = turn !== undefined && !machine && (!alone || relevance.assembles(turn));
    const key = alone || turn === undefined ? one.source.id : relevance.needsOf(turn);
    return { ...one, machine, from: alone ? undefined : from, built, key };
  });
  // A later machine that takes the same as a sooner one is still worth a look of its own.
  for (const one of told)
    if (
      one.rank &&
      told.some(({ rank, key, machine }) => !rank && key === one.key && machine !== one.machine)
    )
      one.key += `:${one.machine}`;
  // A short way from a far planet is of no use to who can take a longer one long before.
  const sooner = (one: SourceWay, other: SourceWay) =>
    +one.late - +other.late || one.cost - other.cost;
  // As in a search from an ore, the best line comes second at worst.
  const plain = new Set(told.filter(({ line }) => !line).map(({ key }) => key));
  const [lead] = told
    .filter(({ line, rank, key }) => line && !rank && !plain.has(key))
    .sort(sooner);
  if (lead) lead.cost = Math.min(lead.cost, ...told.map(({ cost }) => cost + weights.line));
  told.sort((one, other) => one.rank - other.rank || sooner(one, other));
  // Platinum is in a tool that is made of it, but that is no way to come by platinum.
  const real = told.some(({ built, rank }) => !built && !rank)
    ? told.filter(({ built }) => !built)
    : told;
  real.unshift(...real.splice(relevance.leading(real), 1));
  const [first] = real.filter((one) => !isAfar(one, whole, target)).concat(real);
  const ways = new Map<string, ChainWay>();
  /** The material of what the step of each takes. */
  const taken = new Map<ChainWay, number | undefined>();
  // Many ores give molten cobalt, but it is the fusion of that which gives rubidium.
  for (const { source, steps, nodes, cost, machine, from, key, line } of real) {
    const own = from === undefined ? undefined : relevance.bare(from);
    const material = own === undefined ? undefined : whole[own];
    let way = ways.get(key);
    if (!way) {
      const far = cost > first!.cost + SPREAD && whole[nodes[0]!] !== whole[target];
      if (ways.size >= WAYS || (!line && far)) continue;
      way = { machine, from: own === undefined ? undefined : ids[own], sources: [] };
      ways.set(key, way);
      taken.set(way, material);
    }
    // One of the other ingredients of that step isn't where this one comes from.
    if (taken.get(way) !== material || way.sources.some(({ id }) => id === source.id)) continue;
    if (way.sources.length < SOURCES) way.sources.push({ ...source, line: { steps, nodes, cost } });
  }
  const { last, itself } = asides;
  const rest = [...last, ...itself];
  if (!ways.size && !last.length && itself.length) {
    // Oil is in the ground, and a bee makes its comb. Where to find it is all there is to say.
    const { aside, places, drop } = itself[0]!.way.sources[0]!;
    const only = itself.length === 1 && (drop || (aside && aside !== 'trades'));
    if (places.length || only) return [];
  }
  if (instead) {
    rest.push(...[...ways.values()].map((way) => ({ way, stage: way.sources[0]!.stage })));
    ways.clear();
  }
  rest.sort((one, other) => one.stage - other.stage);
  // What everybody hunts mobs for comes before what a factory, or another planet, has to offer.
  const soonest = ways.values().next().value?.sources[0]!.stage ?? NEVER;
  const hunted = rest.filter(
    ({ way, stage }) => way.mobs && (way.sources[0]!.drop || stage <= soonest),
  );
  return [
    ...hunted.map(({ way }) => way),
    ...ways.values(),
    ...rest.filter((one) => !hunted.includes(one)).map(({ way }) => way),
  ];
}
