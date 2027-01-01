import { NEVER } from './chainStages';
import { TERRAIN } from './chainSources';
import type { SourceSurvey } from './chainSurvey';
import type { ChainRelevance } from './chainRelevance';
import type { ChainGraph } from './recipeChain';
import { wayFrom, type Ways } from './recipeChainAhead';
import type { Passage } from './recipeChainPassage';

/** How many times as hard to make as the rest of a step a part of it may be. TNT only presses it. */
const ALIKE = 2;
/** How many recipes take a fluid that is there in any factory. */
const UTILITY = 150;
/** How many materials give a byproduct that says nothing about where it came from. */
const COMMON = 200;

interface JudgeOptions {
  graph: ChainGraph;
  relevance: ChainRelevance;
  survey: SourceSurvey;
  target: number;
  maxDepth: number;
  passage?: Passage;
}

/** What a way from a source is about. */
export interface JudgedWay {
  steps: number[];
  /** What it goes through, from the source to the target, and the materials of that. */
  nodes: number[];
  through: number[];
  /** The materials that it takes from outside. */
  besides: ReadonlySet<number>;
  /** Whether it is about what it starts with, rather than about what that only helps along. */
  main: boolean;
  /** If not, the first step that could do without it: what goes in, and what it is for. */
  loose: string;
  /** The last step that makes the output's material from another one. Later ones only shape it. */
  turn?: number;
  stage: number;
  late: boolean;
}

/** Tells what a way from a source is about. */
export function wayJudge({ graph, relevance, survey, target, maxDepth, passage }: JudgeOptions) {
  const { recipes, ids, gains = [] } = graph;
  const { stages, popular, fluids, solid, foreign, oreForm } = survey;
  const { family, whole, containers, weight, effort, origins, isFluid } = relevance;
  const { members } = relevance.links;
  // Europium oxide and europium make more europium, but steel and coal only change its shape.
  const grows = new Set(
    gains.filter(([item]) => family[item] === family[target]).flatMap(([, ...steps]) => steps),
  );
  const multiplies = (recipe: number, slot: number) =>
    grows.has(recipe) && members(slot).every((item) => family[item] === family[target]);
  /** Whether an ingredient is what the way is to go through, so that it can't do without. */
  const asked = (slot: number) =>
    !!passage && members(slot).every((item) => passage.materials.has(family[item]!));
  /** Water, oxygen and other fluids that so much takes that they are never the point of a route. */
  const utility = (material: number) =>
    fluids.has(material) && !solid.has(material) && popular[material]! >= UTILITY;
  /** Whether the way from an ingredient needs any of some materials, so that it can't do without. */
  const needsAny = ({ via, onto }: Ways, item: number, materials: ReadonlySet<number>) => {
    for (let node = item; node !== target; node = onto[node]!) {
      if (materials.has(family[node]!)) return true;
      if (relevance.inputsOf(via[node]!).some((need) => materials.has(family[need]!))) return true;
    }
    return false;
  };

  /** The way from a source that is there from some stage on, unless it is too long. */
  const judge = (
    ways: Ways,
    start: number,
    since: number,
    lenient = false,
  ): JudgedWay | undefined => {
    const { steps, nodes } = wayFrom(ways, start, target, passage);
    if (steps.length > maxDepth) return;
    const { ahead } = ways;
    const own = new Set(nodes.slice(0, -1).map((node) => family[node]!));
    const known = new Set([start]);
    const through = [family[start]!];
    const besides = new Set<number>();
    /** What it is to go through, if that came from outside too. */
    const lent = new Set<number>();
    let main = true;
    // Whatever acids it takes and however hard those are to make, a metal comes from its own ore.
    const refined = whole[start] === whole[target];
    let loose = '';
    /** The ingredient that could do without. */
    let blame: number | undefined;
    let stage = since;
    let machines = 0;
    let turn: number | undefined;
    for (const [index, recipe] of steps.entries()) {
      const node = nodes[index]!;
      const next = nodes[index + 1]!;
      machines = Math.max(machines, relevance.stageOf(recipe));
      const [, , slots, made] = recipes[recipe]!;
      let carried = 0;
      let heaviest = 0;
      let hardest = 0;
      for (const slot of slots)
        if (members(slot).some((item) => known.has(item))) carried += weight[slot]!;
        else if (asked(slot)) for (const item of members(slot)) lent.add(family[item]!);
        else if (!containers.has(slot) && !multiplies(recipe, slot)) {
          heaviest = Math.max(heaviest, weight[slot]!);
          hardest = Math.max(hardest, effort[slot]!);
          let extra = NEVER;
          // What is in a comb comes from the bees.
          if (members(slot).every(foreign) && !relevance.assembles(recipe)) {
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
              !needsAny(ways, item, own)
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
        heaviest <= carried ||
        // Iron weighs little as so much takes it, but it is no easier to come by than the coal.
        (!isFluid[node] && hardest <= effort[node]! && effort[node]! <= ALIKE * hardest) ||
        relevance.assembles(recipe) ||
        (lenient && family[next] === family[target] && !utility(family[node]!));
      // Sand and air can make an ore, but nobody starts there who can dig it up.
      if (relevance.ores.has(next) && !oreForm[node]) main = false;
      if (relevance.tricks(node, next, recipe, steps[index - 1])) main = false;
      const entered = family[next]!;
      if (entered !== through.at(-1)) {
        // Bone makes a tank gauge, but the steel that it is melted to came from elsewhere.
        // Nor does a way go through tungsten that only mixes some into an alloy and takes it out.
        if (besides.has(entered) || lent.has(entered) || through.includes(entered)) main = false;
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
    }
    const late = relevance.isLate(Math.max(stage, machines));
    return { through, besides, main, loose, stage, steps, nodes, turn, late };
  };
  return { judge, grows, utility };
}
