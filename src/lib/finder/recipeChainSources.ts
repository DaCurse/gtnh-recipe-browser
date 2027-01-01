import { asideWays, type AsideWays } from './chainAsides';
import { listAt } from './chainLists';
import { pauses } from './chainPause';
import { weights, type ChainRelevance } from './chainRelevance';
import type { ChainSource } from './chainSources';
import {
  groupWays,
  isAfar,
  isOre,
  pointless,
  SPREAD,
  type ChainWay,
  type SourceWay,
} from './chainSourceWays';
import type { SourceSurvey } from './chainSurvey';
import { wayJudge } from './chainWayJudge';
import type { ChainGraph } from './recipeChain';
import { laterWaysTo, waysTo, type Ways } from './recipeChainAhead';
import type { Passage } from './recipeChainPassage';

interface SourcesOptions {
  maxDepth: number;
  signal?: AbortSignal;
  /** What a way has to go through. */
  passage?: Passage;
  /** The ways from what grows or comes from a machine, if nothing dug up leads to the output. */
  instead?: AsideWays;
}

/** How often to look for another way from an ore whose best one doesn't need it. */
const ROUNDS = 4;
/** How much further to look for others that join a way. */
const JOINS = 3;
/** What it costs a solid to start with a plant, air or lava: metals come from ores. */
const UNLIKELY = 5;

/** Finds what a player can gather to make something, the easiest first. */
export async function findSources(
  graph: ChainGraph,
  relevance: ChainRelevance,
  everything: SourceSurvey,
  target: number,
  { maxDepth, signal, passage, instead }: SourcesOptions,
): Promise<ChainWay[]> {
  const { slots } = relevance.links;
  const stageOf = (recipe: number) => relevance.stageOf(recipe);
  const grown = new Map(
    instead?.last.flatMap(({ way: { sources } }) =>
      sources.map((source) => [source.line.nodes[0]!, source] as const),
    ),
  );
  const survey = { ...everything, starts: new Map([...everything.starts, ...grown]) };
  const { starts, oreForm } = survey;
  const { family, whole, containers, isFluid } = relevance;
  const { judge, grows, utility } = wayJudge({
    graph,
    relevance,
    survey,
    target,
    maxDepth,
    passage,
  });
  const extraCost = (source: ChainSource, stage: number) =>
    relevance.lateAt(stage) + (isOre(source) || isFluid[target] ? 0 : UNLIKELY);
  /** Where the way from a source begins in the lists, which keep those that have to pass apart. */
  const begin = (start: number) => (passage ? start + family.length : start);
  /** The way from a source, with what it costs once the player has all that it takes. */
  const wayOf = (
    ways: Ways,
    node: number,
    source: ChainSource,
    lenient?: boolean,
  ): SourceWay | undefined => {
    const ahead = ways.ahead[begin(node)]!;
    const way = ahead < Infinity ? judge(ways, node, source.stage, lenient) : undefined;
    return way && { ...way, source, cost: ahead + extraCost(source, way.stage) };
  };
  /** What goes into a step that could do without, and the ingredient that it is for or its result. */
  const helped = new Set<string>();
  const helpedSlots = new Set<number>();
  const doesWithout = (needs: Uint32Array, slot: number, output: number) =>
    helpedSlots.has(slot) &&
    (helped.has(`${slot}>${output}`) || needs.some((other) => helped.has(`${slot}+${other}`)));
  const options = {
    /** Whether an ingredient isn't what the result is made of. */
    idle: (recipe: number, slot: number, output: number) => {
      const needs = listAt(slots, recipe);
      const [own, made] = [family[slot]!, family[output]!];
      return (
        relevance.mines(recipe) ||
        // An old motor gives the steel that it is made of, not the oxygen that melts it down.
        (relevance.recycles(recipe) && needs.length > 1 && isFluid[slot] === 1) ||
        // Helium only cools hot osmiridium.
        (needs.length > 1 &&
          !grows.has(recipe) &&
          needs.some((other) => {
            const material = family[other]!;
            return material !== own && (material === made || material === family[target]);
          })) ||
        // A cell only holds what it is filled with.
        (own !== made && containers.has(slot)) ||
        doesWithout(needs, slot, output)
      );
    },
    ends: new Set(starts.keys()),
    known: new Set<number>(),
    spread: SPREAD + JOINS,
    passage,
    pause: pauses(signal),
  };
  const found: SourceWay[] = [];
  /** Those that only help something else along: water washes an ore, but gives no metal. */
  const helpers: SourceWay[] = [];
  let best = Infinity;
  let asides: AsideWays = instead ?? { last: [], itself: [], spare: [], lines: () => [] };
  const asidesOf = (ways: Ways) =>
    asideWays({
      graph,
      relevance,
      survey,
      target,
      ahead: (node) => ways.ahead[begin(node)]!,
      wayOf: (node, source) => wayOf(ways, node, source),
    });
  const left = new Map(starts);
  left.delete(target);
  let last!: Ways;
  for (let round = 0, again = true; again && round < ROUNDS; round++) {
    const ways = await waysTo(relevance, target, options);
    const candidates = [...left]
      .map(([node, source]) => ({
        node,
        source,
        cost: ways.ahead[begin(node)]! + extraCost(source, source.stage),
      }))
      .filter(({ cost }) => cost < Infinity)
      .sort((one, other) => one.cost - other.cost);
    last = ways;
    if (!round && !instead) asides = asidesOf(ways);
    again = false;
    for (const { node, source, cost } of candidates) {
      // The ore of the output itself is always worth a mention, however far away it is.
      if (cost > best + SPREAD + JOINS && whole[node] !== whole[target]) continue;
      const way = wayOf(ways, node, source);
      if (!way) continue;
      if (way.main) {
        found.push(way);
        if (!isAfar(way, whole, target)) best = Math.min(best, way.cost);
        left.delete(node);
      } else {
        if (!round) helpers.push(way);
        // Its best way may not need an ore that gives the output by the next one.
        if (isOre(source)) {
          helped.add(way.loose);
          helpedSlots.add(parseInt(way.loose));
          again = true;
        }
      }
    }
  }
  const helps = pointless(found, utility);
  const own = found.filter((way) => !helps(way));
  if (!own.length) {
    if (instead) return [];
    // Nitrogen only helps to make prismatic acid. That is made of algae, which is what counts then.
    const meantOf = ({ last, lines, spare }: AsideWays) => {
      const meant = [...last, ...lines()];
      return meant.length ? meant : spare;
    };
    let meant = meantOf(asides);
    // The best way from there may not need it either.
    if (!meant.length) meant = meantOf(asidesOf(last));
    if (meant.length) {
      asides = { ...asides, last: meant };
      const options = { maxDepth, signal, passage, instead: asides };
      const ways = await findSources(graph, relevance, everything, target, options);
      if (ways.length) return ways;
      helpers.length = 0;
    }
  }

  /**
   * What goes into the easiest step to the output's material may get there by another machine too: a
   * reactor turns tungsten to osmium, and so does fusion with helium.
   */
  const waysByOthers = async () => {
    const others: SourceWay[] = [];
    /** What goes into the steps that ways are known for, or that any common machine does. */
    const turned = new Set(
      graph.recipes.flatMap(([, , , outputs], recipe) =>
        !relevance.notable(recipe) && outputs.some((output) => family[output] === family[target])
          ? [relevance.needsOf(recipe)]
          : [],
      ),
    );
    /** The material that each of them carries, by itself and with the machine. */
    const direct = new Set<number>();
    const methods = new Set<string>();
    const methodOf = ({ turn, through }: SourceWay) =>
      `${relevance.machine(turn!)} ${through.at(-2)!}`;
    for (let round = 0, fresh = own; fresh.length && round < ROUNDS; round++) {
      for (const way of fresh)
        if (way.turn !== undefined) {
          turned.add(relevance.needsOf(way.turn));
          direct.add(way.through.at(-2)!);
          methods.add(methodOf(way));
        }
      const ways = await waysTo(relevance, target, {
        ...options,
        idle: (recipe, slot, output) => {
          const [own, made] = [family[slot]!, family[output]!];
          if (own !== family[target] && made === family[target]) {
            if (!relevance.notable(recipe) || relevance.assembles(recipe)) return true;
            if (turned.has(relevance.needsOf(recipe))) return true;
            // Going on from what turns into the output at once is only a longer form of that.
          } else if (own !== made && direct.has(own)) return true;
          return options.idle(recipe, slot, output);
        },
      });
      fresh = [...starts].flatMap(([node, source]) => {
        if (node === target) return [];
        const way = wayOf(ways, node, source);
        // Of what turns into the output anyway, the other ingredient may well be the harder one.
        const known = way && !way.main && direct.has(way.through.at(-2)!);
        const one = known ? wayOf(ways, node, source, true) : way;
        return one?.main && one.turn !== undefined && one.cost <= best + SPREAD && !helps(one)
          ? [one]
          : [];
      });
      others.push(...fresh.filter((way) => !methods.has(methodOf(way))));
    }
    return others;
  };
  /** A machine from the end of the game hides the way that everybody takes until then. */
  const waysUntilLate = async () => {
    const sooner: SourceWay[] = [];
    const late = own.filter(({ turn }) => turn !== undefined && relevance.isLate(stageOf(turn)));
    if (!late.length) return sooner;
    const when = Math.min(...late.map(({ turn }) => stageOf(turn!)));
    const ways = await waysTo(relevance, target, {
      ...options,
      idle: (recipe, slot, output) => stageOf(recipe) >= when || options.idle(recipe, slot, output),
    });
    for (const { nodes, source, steps, cost } of late) {
      const way = wayOf(ways, nodes[0]!, source, true);
      if (!way?.main || way.turn === undefined || way.cost > cost + SPREAD) continue;
      if (relevance.latestOf(way.steps) < relevance.latestOf(steps)) sooner.push(way);
    }
    return sooner;
  };
  /** The easiest way from an ore hides the line that the pack has for it, which is worth a look too. */
  const linesOfThePack = async () => {
    const lines: SourceWay[] = [];
    /** What the shorter ways turn into the output's material, with whichever gas or machine. */
    const short = new Set<number>();
    const purposeMade = (item: number) =>
      relevance.purposeMade(item) || oreForm[item] === 1 || family[item] === family[target];
    const unlined = new Map(
      found
        .filter(({ source, nodes }) => isOre(source) || grown.has(nodes[0]!))
        .map((one) => [one.nodes[0]!, one]),
    );
    const furthest = Math.max(...[...unlined.values()].map(({ cost }) => cost));
    for (let round = 0; round < ROUNDS && unlined.size; round++) {
      const ways = await waysTo(relevance, target, {
        ...options,
        idle: (recipe, slot, output) =>
          (family[output] === family[target] && short.has(family[slot]!)) ||
          options.idle(recipe, slot, output),
        ends: new Set(unlined.keys()),
        allowed: purposeMade,
        spread: furthest * weights.longer,
      });
      const before = short.size;
      for (const [node, { source, cost: least }] of unlined) {
        const way = wayOf(ways, node, source);
        if (!way || way.cost > least * weights.longer) continue;
        if (relevance.isLine(way.nodes, new Set([whole[node]!]))) {
          unlined.delete(node);
          if (way.main && way.nodes.slice(1).every(purposeMade)) lines.push(way);
        } else if (way.turn !== undefined) short.add(way.through.at(-2)!);
      }
      if (short.size === before) break;
    }
    return lines;
  };
  /** What only comes late in the game may have a later machine for it, which is no detour then. */
  const laterWays = async () => {
    const isLater = relevance.laterFor(target);
    if (!isLater || best === Infinity) return [];
    const later: SourceWay[] = [];
    const ways = await laterWaysTo(relevance, target, isLater, options);
    /** What a way costs besides coming late. */
    const detour = ({ cost, stage, steps }: SourceWay) =>
      relevance.detour(steps, cost) - relevance.lateAt(stage);
    const early = Math.min(...found.map(detour));
    for (const [node, source] of starts) {
      const way = node === target ? undefined : wayOf(ways, node, source, true);
      const turn = way?.main ? relevance.turnOf(way.steps, target, whole) : undefined;
      if (!way || turn === undefined || !isLater(turn)) continue;
      if (detour(way) <= relevance.methodLimit(early)) later.push(way);
    }
    const least = new Map<string, number>();
    for (const { turn, cost } of later)
      least.set(
        relevance.machine(turn!),
        Math.min(cost, least.get(relevance.machine(turn!)) ?? cost),
      );
    return later.filter(({ turn, cost }) => cost <= least.get(relevance.machine(turn!))! + JOINS);
  };

  // Each stands by itself, unless it is among the others now.
  const used = new Set(own.map(({ nodes }) => nodes[0]!));
  const apart = asides.last.filter(({ way: { sources } }) => !used.has(sources[0]!.line.nodes[0]!));
  return groupWays({
    graph,
    relevance,
    target,
    found: own,
    helpers,
    others: [...(await waysByOthers()), ...(await waysUntilLate())],
    lines: await linesOfThePack(),
    later: await laterWays(),
    asides: { ...asides, last: apart, itself: passage ? [] : asides.itself },
    instead: !!instead,
  });
}
