import { listAt } from './chainLists';
import type { ChainRelevance } from './chainRelevance';
import type { ChainGraph } from './recipeChain';

/** After the last stage of the game: out of reach. */
export const NEVER = 13;

/**
 * The stage of the game that each item is within reach at, by the latest thing it can't avoid.
 * `given` says when a player has what isn't made, or what is there anyway.
 */
export function stagesFrom(
  { recipes, ids }: ChainGraph,
  relevance: ChainRelevance,
  given: (node: number, made: boolean) => number | undefined,
): Uint8Array {
  const { members, groupsOf, consumers } = relevance.links;
  const made = new Uint8Array(ids.length);
  for (const [, , , outputs] of recipes)
    for (const output of outputs) for (const item of members(output)) made[item] = 1;
  const stages = new Uint8Array(ids.length).fill(NEVER);
  const missing = Uint8Array.from(recipes, ([, , inputs]) => inputs.length);
  const layers = Array.from({ length: NEVER + 1 }, (): number[] => []);
  let stage = 0;
  const reach = (node: number, at: number) => {
    if (at >= stages[node]!) return;
    stages[node] = at;
    layers[at]!.push(node);
  };
  ids.forEach((_, node) => {
    const at = given(node, made[node] === 1);
    if (at !== undefined) reach(node, at);
  });
  const finish = (recipe: number) => {
    const at = Math.min(NEVER - 1, Math.max(stage, Math.ceil(relevance.stageOf(recipe))));
    for (const output of recipes[recipe]![3]) for (const item of members(output)) reach(item, at);
  };
  recipes.forEach(([, , inputs], recipe) => {
    if (!inputs.length) finish(recipe);
  });
  const done = new Uint8Array(ids.length);
  for (; stage < NEVER; stage++)
    for (const node of layers[stage]!) {
      if (done[node]) continue;
      done[node] = 1;
      for (const group of listAt(groupsOf, node)) reach(group, stage);
      for (const recipe of listAt(consumers, node)) if (--missing[recipe]! === 0) finish(recipe);
    }
  return stages;
}
