import { listAt, weights, type ChainRelevance } from './chainRelevance';
import { dugForms, METEOR, TERRAIN, type ChainSource } from './chainSources';
import { NEVER, stagesFrom } from './chainStages';
import type { ChainGraph } from './recipeChain';
import { waysTo } from './recipeChainAhead';
import type { Passage } from './recipeChainPassage';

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
}
/** Sources that meet in what the same machine turns into the output's material. */
export interface ChainWay {
  /** The recipe type of that step, unless the output's material is in the source already. */
  machine?: string;
  /** What the step takes. */
  from?: string;
  sources: ChainStart[];
}

interface SourcesOptions {
  maxDepth: number;
  signal?: AbortSignal;
  /** What a way has to go through. */
  passage?: Passage;
}

/** How many ways to list, and how many sources of each. */
const WAYS = 12;
/** How much heavier a borrowed ingredient may be than what the way carries. */
const MAIN = 1;
const SOURCES = 12;
/** How often to look for another way from an ore whose best one doesn't need it. */
const ROUNDS = 4;

/** How much worse than the best start others may be. A tier of power more is no reason to hide one. */
const SPREAD = 16;
/** How much further to look for others that join a way. */
const JOINS = 3;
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
/** The raw form of one, as GregTech drops it. */
const RAW_ORE = /^i:gregtech:gt\.metaitem\.03:5\d{3}$/;
/** What the ore dictionary calls one. */
const ORE_NAME = /^o:ore[A-Z]/;
/** When to expect what the graph doesn't say the origin of, such as crops and combs. */
const UNKNOWN = 4;
const isOre = ({ id, places, meteors, asteroid }: ChainSource) =>
  id.startsWith('i:') && (places.length > 0 || !!meteors || !!asteroid);

/** What only ever comes out of an ore, such as the crushed and the washed form of it. */
function oreForms(
  { recipes, ids }: ChainGraph,
  { links }: ChainRelevance,
  foreign: (item: number) => boolean,
): Uint8Array {
  const { members, groupsOf, consumers } = links;
  const forms = new Uint8Array(ids.length);
  /** How many recipes make each item without an ore. */
  const others = new Uint32Array(ids.length);
  recipes.forEach(([, , inputs, outputs]) => {
    if (inputs.some((slot) => members(slot).every(foreign))) return;
    for (const item of new Set(outputs.flatMap(members))) others[item]!++;
  });
  const seen = new Uint8Array(recipes.length);
  const queue: number[] = [];
  const mark = (item: number) => {
    if (forms[item]) return;
    forms[item] = 1;
    queue.push(item);
  };
  ids.forEach((id, item) => {
    if (ORE.test(id)) mark(item);
  });
  for (let item = queue.pop(); item !== undefined; item = queue.pop())
    for (const slot of [item, ...listAt(groupsOf, item)])
      for (const recipe of listAt(consumers, slot)) {
        if (seen[recipe] || !members(slot).every((member) => forms[member])) continue;
        if (recipes[recipe]![2].some((input) => members(input).every(foreign))) continue;
        seen[recipe] = 1;
        for (const output of new Set(recipes[recipe]![3].flatMap(members)))
          if (others[output]! && !--others[output]!) mark(output);
      }
  return forms;
}

/** What is the same for every output. */
export function surveySources(
  graph: ChainGraph,
  relevance: ChainRelevance,
  lookup: ReadonlyMap<string, number>,
  sources: readonly ChainSource[],
) {
  const { recipes, ids } = graph;
  const { family, containers, filled, uses } = relevance;
  const popular = new Float64Array(family.length);
  const fluids = new Set<number>();
  const solid = new Set<number>();
  const { groupsOf, processors, members } = relevance.links;
  family.forEach((material, node) => {
    popular[material] = Math.max(popular[material]!, uses[node]!);
    if (ids[node]!.startsWith('f:')) fluids.add(material);
    else if (members(node).some((item) => !filled.has(item) && !containers.has(item)))
      solid.add(material);
  });
  const starts = new Map<number, ChainSource>();
  for (const source of sources) {
    const node = lookup.get(source.id);
    if (node !== undefined) starts.set(node, source);
  }
  // Meteors also bring whole landscapes, glass and blocks of metal. Of those only an ore counts, and
  // only if it gives something that no ore from elsewhere does.
  const whole = relevance.materials();
  const placed = ({ meteors, id }: ChainSource) => !meteors || RAW_ORE.test(id);
  const dug = new Set(
    [...starts].filter(([, source]) => placed(source)).map(([node]) => whole[node]!),
  );
  for (const [node, source] of starts) {
    if (placed(source)) continue;
    const named = [...listAt(groupsOf, node)].some((group) => ORE_NAME.test(ids[group]!));
    const gives = [...listAt(processors, node)].flatMap((recipe) =>
      recipes[recipe]![3].slice(0, 1).flatMap(members),
    );
    if (!named || [node, ...gives].some((item) => dug.has(whole[item]!))) starts.delete(node);
  }
  const reckon = () =>
    stagesFrom(
      graph,
      relevance,
      (node, made) =>
        starts.get(node)?.stage ?? (made || ORE.test(ids[node]!) ? undefined : UNKNOWN),
    );
  let stages = reckon();
  // The ore of a far planet may fall from the sky long before a rocket gets there.
  for (const [node, { falls, ...source }] of starts) {
    if (!falls) continue;
    const meteors = falls
      .map(({ focus, page }) => ({
        page,
        stage: Math.max(METEOR, stages[lookup.get(focus)!] ?? NEVER),
      }))
      .sort((one, other) => one.stage - other.stage);
    const sooner = meteors.filter(({ stage }) => stage < source.stage);
    const later = meteors.slice(sooner.length);
    starts.set(node, {
      ...source,
      stage: sooner[0]?.stage ?? source.stage,
      pages: [
        ...sooner.map(({ page }) => page),
        ...(source.pages ?? []),
        ...later.map(({ page }) => page),
      ],
    });
  }
  stages = reckon();
  // A meteor is as late as what it takes.
  for (const [node, source] of starts) {
    if (!source.meteors) continue;
    const takenAt = (focus: string) => stages[lookup.get(focus)!] ?? NEVER;
    const order = source.meteors
      .map((focus, index) => ({ focus, page: source.pages![index]! }))
      .sort((one, other) => takenAt(one.focus) - takenAt(other.focus));
    starts.set(node, {
      ...source,
      meteors: order.map(({ focus }) => focus),
      pages: order.map(({ page }) => page),
      stage: Math.max(source.stage, takenAt(order[0]!.focus)),
    });
  }
  // Asteroids have ores that no planet has.
  recipes.forEach(([, , inputs, outputs], recipe) => {
    if (!inputs.length || !relevance.mines(recipe)) return;
    for (const output of outputs) {
      const forms = dugForms(ids[output]!).map((id) => lookup.get(id));
      const raw = forms[0];
      if (raw === undefined || forms.some((form) => form !== undefined && starts.has(form)))
        continue;
      const stage = Math.ceil(relevance.stageOf(recipe));
      starts.set(raw, { id: ids[raw]!, stage, places: [], asteroid: true });
    }
  });
  const made = new Set(recipes.flatMap(([, , , outputs]) => outputs.flatMap(members)));
  /** Neither made nor found, such as the combs of bees and the leaves of crops. */
  const foreign = (item: number) => !made.has(item) && !starts.has(item) && !ORE.test(ids[item]!);
  const oreForm = oreForms(graph, relevance, foreign);
  return { starts, stages, popular, fluids, solid, foreign, oreForm };
}

/** Finds what a player can gather to make something, the easiest first. */
export async function findSources(
  graph: ChainGraph,
  relevance: ChainRelevance,
  { starts, stages, popular, fluids, solid, foreign, oreForm }: ReturnType<typeof surveySources>,
  target: number,
  { maxDepth, signal, passage }: SourcesOptions,
): Promise<ChainWay[]> {
  const { recipes, ids, gains = [] } = graph;
  const { members } = relevance.links;
  const { family, containers, weight, origins } = relevance;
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
  const multiplies = (recipe: number, slot: number) =>
    grows.has(recipe) && members(slot).every((item) => family[item] === family[target]);
  const whole = relevance.materials();
  const isLater = relevance.laterFor(target);
  /** What goes into a step, and the ingredient of it that could do without. */
  const helped = new Set<string>();
  const helpedSlots = new Set<number>();
  const options = {
    // A cell only holds what it is filled with, and helium only cools hot osmiridium.
    idle: (recipe: number, slot: number, output: number) =>
      relevance.mines(recipe) ||
      (helpedSlots.has(slot) &&
        (helped.has(`${slot}>${output}`) ||
          recipes[recipe]![2].some((other) => helped.has(`${slot}+${other}`)))) ||
      (containers.has(slot) && family[slot] !== family[output]) ||
      // An old motor gives the steel that it is made of, not the oxygen that melts it down.
      (ids[slot]!.startsWith('f:') &&
        recipes[recipe]![2].length > 1 &&
        relevance.recycles(recipe)) ||
      (!grows.has(recipe) &&
        recipes[recipe]![2].some(
          (other) =>
            other !== slot &&
            family[other] !== family[slot] &&
            (family[other] === family[target] || family[other] === family[output]),
        )),
    ends: new Set(starts.keys()),
    known: new Set<number>(),
    spread: SPREAD + JOINS,
    passage,
    pause,
  };
  let { ahead, via, onto } = await waysTo(relevance, recipes, target, options);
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
  /** Where the way from a source begins in the lists, which keep those that have to pass apart. */
  const begin = (start: number) => (passage ? start + family.length : start);
  /** The materials that a way goes through, and whether it is about what it starts with. */
  const follow = (start: number, lenient = false) => {
    const line: Array<{ node: number; recipe: number; next: number }> = [];
    for (let at = begin(start); at !== target; at = onto[at]!)
      line.push({
        node: at % family.length,
        recipe: via[at]!,
        next: onto[at]! % family.length,
      });
    const own = new Set(line.map(({ node }) => family[node]!));
    const known = new Set([start]);
    const through = [family[start]!];
    const besides = new Set<number>();
    let main = true;
    // Whatever acids it takes and however hard those are to make, a metal comes from its own ore.
    const refined = whole[start] === whole[target];
    /** The first step that could do without it. */
    let loose = '';
    let blame: number | undefined;
    let { stage } = starts.get(start)!;
    let machines = 0;
    const steps: number[] = [];
    const nodes = [start];
    let before: number | undefined;
    /** The last step that makes the output's material from another one. Later ones only shape it. */
    let turn: number | undefined;
    for (const { node, recipe, next } of line) {
      if (steps.push(recipe) > maxDepth) return;
      nodes.push(next);
      machines = Math.max(machines, relevance.stageOf(recipe));
      const [, , slots, made] = recipes[recipe]!;
      let carried = 0;
      let heaviest = 0;
      for (const slot of slots)
        if (members(slot).some((item) => known.has(item))) carried += weight[slot]!;
        else if (!containers.has(slot) && !multiplies(recipe, slot)) {
          heaviest = Math.max(heaviest, weight[slot]!);
          let extra = NEVER;
          // What is in another ore comes from that ore, and what is in a comb from the bees.
          if (
            members(slot).every((item) => oreForm[item] && !own.has(family[item]!)) ||
            (members(slot).every(foreign) && !relevance.assembles(recipe))
          ) {
            main = false;
            blame ??= slot;
          }
          for (const item of members(slot)) {
            besides.add(family[item]!);
            extra = Math.min(extra, stages[item]!);
            if (
              !refined &&
              !utility(family[item]!) &&
              !relevance.assembles(recipe) &&
              ahead[item]! < ahead[node]! &&
              !needsAny(item, own)
            ) {
              main = false;
              blame ??= slot;
            }
          }
          stage = Math.max(stage, extra);
        }
      // The catalyst of a plasma forge weighs more than what it is for.
      main &&=
        refined ||
        heaviest <= MAIN * carried ||
        relevance.assembles(recipe) ||
        (lenient && family[next] === family[target] && !utility(family[node]!));
      // Sand and air can make an ore, but nobody starts there who can dig it up.
      if (ORE.test(ids[next]!) && !oreForm[node]) main = false;
      if (
        before !== undefined &&
        (relevance.undoes(node, next, recipe, before) || relevance.swaps(before, next))
      )
        main = false;
      const entered = family[next]!;
      if (entered !== through.at(-1)) {
        // Bone makes a tank gauge, but the steel that it is melted to came from elsewhere.
        if (besides.has(entered) || through.includes(entered)) main = false;
        // Nearly every ore gives a little stone dust.
        if (next !== target && relevance.loss(recipe, next) && origins[entered]! >= COMMON)
          main = false;
        // Naquadah is not in the stone around its ore. Dirt gives sand, which is just as common.
        if (
          !TERRAIN.includes(ids[start]!) &&
          relevance.needless([family[start]!, entered, family[target]!], new Set([family[start]!]))
        )
          main = false;
        through.push(entered);
        if (entered === family[target]) turn = recipe;
      }
      if (!main) {
        const slot = slots.find((slot) => members(slot).includes(node))!;
        loose ||= blame === undefined ? `${slot}>${next}` : `${slot}+${blame}`;
      }
      for (const item of made.flatMap(members)) known.add(item);
      before = recipe;
    }
    const late = relevance.isLate(Math.max(stage, machines));
    return { through, besides, main, loose, stage, steps, nodes, turn, late };
  };
  interface Found extends NonNullable<ReturnType<typeof follow>> {
    source: ChainSource;
    cost: number;
  }
  const found: Found[] = [];
  /** Those that only help something else along: water washes an ore, but gives no metal. */
  const helpers: Found[] = [];
  let best = Infinity;
  const extraCost = (source: ChainSource, stage: number) =>
    relevance.lateAt(stage) + (isOre(source) || ids[target]!.startsWith('f:') ? 0 : UNLIKELY);
  const left = new Map(starts);
  left.delete(target);
  for (let round = 0; ; round++) {
    const candidates = [...left]
      .map(([node, source]) => ({
        node,
        source,
        cost: ahead[begin(node)]! + extraCost(source, source.stage),
      }))
      .filter(({ cost }) => cost < Infinity)
      .sort((one, other) => one.cost - other.cost);
    let again = false;
    for (const { node, source, cost } of candidates) {
      // The ore of the output itself is always worth a mention, however far away it is.
      if (cost > best + SPREAD + JOINS && whole[node] !== whole[target]) continue;
      const way = follow(node);
      if (!way) continue;
      // What has to be brought along can come later than what it starts with.
      const own = ahead[begin(node)]! + extraCost(source, way.stage);
      if (way.main) {
        found.push({ ...way, source, cost: own });
        best = Math.min(best, own);
        left.delete(node);
      } else {
        if (!round) helpers.push({ ...way, source, cost: own });
        // Its best way may not need an ore that gives the output by the next one.
        if (isOre(source)) {
          helped.add(way.loose);
          helpedSlots.add(parseInt(way.loose));
          again = true;
        }
      }
    }
    if (!again || round + 1 >= ROUNDS) break;
    ({ ahead, via, onto } = await waysTo(relevance, recipes, target, options));
  }
  // The easiest way from an ore hides the line that the pack has for it, which is worth a look too.
  const lines: Found[] = [];
  /** What the shorter ways turn into the output's material, with whichever gas or machine. */
  const short = new Set<number>();
  const purposeMade = (item: number) =>
    relevance.purposeMade(item) || oreForm[item] === 1 || family[item] === family[target];
  const unlined = new Map(
    found.filter(({ source }) => isOre(source)).map((one) => [one.nodes[0]!, one]),
  );
  const furthest = Math.max(...[...unlined.values()].map(({ cost }) => cost));
  for (let round = 0; round < ROUNDS && unlined.size; round++) {
    ({ ahead, via, onto } = await waysTo(relevance, recipes, target, {
      ...options,
      idle: (recipe, slot, output) =>
        (family[output] === family[target] && short.has(family[slot]!)) ||
        options.idle(recipe, slot, output),
      ends: new Set(unlined.keys()),
      allowed: purposeMade,
      spread: furthest * weights.longer,
    }));
    const before = short.size;
    for (const [node, { source, cost: least }] of unlined) {
      const way = ahead[begin(node)]! < Infinity && follow(node);
      if (!way) continue;
      const cost = ahead[begin(node)]! + extraCost(source, way.stage);
      if (cost > least * weights.longer) continue;
      if (relevance.isLine(way.nodes, new Set([whole[node]!]))) {
        unlined.delete(node);
        if (way.main && way.nodes.slice(1).every(purposeMade)) lines.push({ ...way, source, cost });
      } else if (way.turn !== undefined) short.add(way.through.at(-2)!);
    }
    if (short.size === before) break;
  }
  // What only comes late in the game may have a later machine for it, which is no detour then.
  let later: Found[] = [];
  if (isLater && best < Infinity) {
    ({ ahead, via, onto } = await waysTo(relevance, recipes, target, {
      ...options,
      idle: (recipe, slot, output) =>
        (family[output] === family[target] &&
          family[slot] !== family[target] &&
          !isLater(recipe)) ||
        options.idle(recipe, slot, output),
    }));
    /** What a way costs besides coming late. */
    const detour = ({ cost, stage, steps }: Pick<Found, 'cost' | 'stage' | 'steps'>) =>
      cost - relevance.lateAt(stage) - relevance.lateness(steps);
    const early = Math.min(...found.map(detour));
    for (const [node, source] of starts) {
      const way = node !== target && ahead[begin(node)]! < Infinity && follow(node, true);
      const turn = way && way.main ? relevance.turnOf(way.steps, target, whole) : undefined;
      if (!way || turn === undefined || !isLater(turn)) continue;
      const cost = ahead[begin(node)]! + extraCost(source, way.stage);
      if (detour({ ...way, cost }) <= relevance.methodLimit(early))
        later.push({ ...way, source, cost });
    }
    const least = new Map<string, number>();
    for (const { turn, cost } of later)
      least.set(
        relevance.machine(turn!),
        Math.min(cost, least.get(relevance.machine(turn!)) ?? cost),
      );
    later = later.filter(({ turn, cost }) => cost <= least.get(relevance.machine(turn!))! + JOINS);
  }
  // Coke and cactus charcoal make steel alike, but none without iron: it comes from the iron.
  // Far worse ways don't count for that, however many there are.
  const close = found.filter(({ cost }) => cost <= best + weights.behind);
  const share = new Map<number, number>();
  for (const { through, besides } of close)
    for (const material of new Set([...through.slice(0, -1), ...besides]))
      share.set(material, (share.get(material) ?? 0) + 1);
  const gives = (material: number) =>
    close.filter(({ through }) => through.slice(0, -1).includes(material)).length;
  const essential = [...share]
    .filter(
      ([material, count]) =>
        count >= ESSENTIAL * close.length &&
        !utility(material) &&
        gives(material) >= GIVEN * close.length,
    )
    .map(([material]) => material);
  const needed = essential.length
    ? found.filter(
        ({ through, besides }) =>
          essential.some((material) => through.includes(material)) ||
          !essential.some((material) => besides.has(material)),
      )
    : found;
  // Sugar cane gives an acid, but the metal is in the ore that the acid dissolves.
  const mined = new Set<number>();
  for (const { source, through } of needed)
    if (isOre(source))
      for (const material of through.slice(0, -1)) if (!utility(material)) mined.add(material);
  const own = needed.filter(
    ({ source, through, besides }) =>
      isOre(source) ||
      through.slice(1, -1).some((material) => mined.has(material)) ||
      ![...besides].some((material) => mined.has(material)),
  );
  const named = (recipe?: number) => (recipe === undefined ? undefined : relevance.machine(recipe));
  const notable = ({ turn }: { turn?: number }) =>
    turn !== undefined && relevance.notable(turn) ? named(turn) : undefined;
  // The route from a source takes its easiest way, unless the list names the machine of another one.
  const easiest = new Map(helpers.map((one) => [one.source, one]));
  const listed = (own.length ? own : helpers)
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
    ...lines.map((one) => ({ ...one, line: true, rank: 0 })),
    ...later.map((one) => ({ ...one, line: true, rank: 1 })),
  ].map((one) => {
    const turn = relevance.turnOf(one.steps, target, whole);
    const from = turn === undefined ? undefined : one.nodes[one.steps.lastIndexOf(turn)]!;
    const machine = named(relevance.keyStep(one.steps, target));
    // An ore that has the output's material, or only something with it in it, stands for itself.
    const alone = from === undefined || (!machine && whole[from] === whole[one.nodes[0]!]);
    const built = turn !== undefined && !machine && (!alone || relevance.assembles(turn));
    // A bigger machine that takes the same makes no other way of it, with or without cells.
    const taken = (turn === undefined ? [] : recipes[turn]![2]).filter((slot) => weight[slot]);
    const needs = new Set(
      taken.filter((slot) => !containers.has(slot)).map((slot) => whole[slot]!),
    );
    const key = alone ? one.source.id : [...needs].sort((a, b) => a - b).join();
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
  const sooner = (one: Found, other: Found) => +one.late - +other.late || one.cost - other.cost;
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
  const ways = new Map<string, ChainWay>();
  /** The material of what the step of each takes. */
  const taken = new Map<ChainWay, number | undefined>();
  // Many ores give molten cobalt, but it is the fusion of that which gives rubidium.
  for (const { source, steps, nodes, cost, machine, from, key, line } of real) {
    const own = from === undefined ? undefined : relevance.bare(from);
    const material = own === undefined ? undefined : whole[own];
    let way = ways.get(key);
    if (!way) {
      const far = cost > real[0]!.cost + SPREAD && whole[nodes[0]!] !== whole[target];
      if (ways.size >= WAYS || (!line && far)) continue;
      way = { machine, from: own === undefined ? undefined : ids[own], sources: [] };
      ways.set(key, way);
      taken.set(way, material);
    }
    // One of the other ingredients of that step isn't where this one comes from.
    if (taken.get(way) !== material || way.sources.some(({ id }) => id === source.id)) continue;
    if (way.sources.length < SOURCES) way.sources.push({ ...source, line: { steps, nodes, cost } });
  }
  return [...ways.values()];
}
