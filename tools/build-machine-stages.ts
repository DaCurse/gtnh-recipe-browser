/**
 * Writes how far into the game each machine is, for Recipe Chain. Run it after a dataset update:
 * `npm run build:machine-stages`.
 *
 * A stage is a voltage tier. A recipe can run once its power, its machine and everything it
 * consumes can be there, so an endgame machine with cheap recipes still counts as endgame.
 */
import { writeFile } from 'node:fs/promises';
import { listAt, packLists, Queue } from '../src/lib/finder/chainRelevance';
import type { ChainGraph } from '../src/lib/finder/recipeChain';
import { readChainData } from './chain-benchmark/data';
import { readPublishedDataset } from './topic-pages/dataset';

/** The stage of a machine when no recipe explains how to get it. */
const UNKNOWN = 1;
const OUTPUT = 'src/lib/generated/machineStages.ts';

export interface StageSource {
  graph: Pick<ChainGraph, 'ids' | 'groups' | 'recipes'> & { machines: readonly string[] };
  /** The voltage tier of each recipe. */
  tiers: ArrayLike<number>;
  /** The items that run the recipes of a machine. */
  crafters: ReadonlyMap<string, readonly number[]>;
  name(node: number): string;
}

/** Machines that are not listed are there from the start. */
export function machineStages({ graph, tiers, crafters, name }: StageSource) {
  const { ids, recipes, machines } = graph;
  const size = ids.length;
  const groups = new Map(graph.groups);
  const members = (node: number) => groups.get(node) ?? [node];
  const made = new Uint8Array(size);
  for (const [, , inputs, outputs, tools] of recipes)
    for (const output of outputs)
      for (const item of members(output))
        // A copied mold does not explain the first one.
        if (![...inputs, ...tools].includes(item)) made[item] = 1;

  const runs = new Map<number, string[]>();
  const machineStage = new Map<string, number>();
  const waiting = new Map<string, Array<[recipe: number, stage: number]>>();
  for (const machine of new Set(machines)) {
    const items = (crafters.get(machine) ?? []).filter((item) => made[item]);
    if (machine.startsWith('recipeType:minecraft:') || !items.length) machineStage.set(machine, 0);
    else {
      waiting.set(machine, []);
      for (const item of items) runs.set(item, [...(runs.get(item) ?? []), machine]);
    }
  }
  // Turning the block of an older version into the current one is no way to get a first one.
  const replaces = ({ 2: inputs, 3: outputs }: ChainGraph['recipes'][number]) =>
    inputs.length === 1 &&
    !made[inputs[0]!] &&
    outputs.some((output) => runs.has(output) && name(output) === name(inputs[0]!));

  const users = packLists(size, (add) =>
    recipes.forEach((recipe, index) => {
      if (!replaces(recipe)) for (const input of recipe[2]) add(input, index);
    }),
  );
  const groupsOf = packLists(size, (add) => {
    for (const [group, items] of graph.groups) for (const item of items) add(item, group);
  });
  const missing = recipes.map(([, , inputs]) => inputs.length);
  const stages = new Float64Array(size).fill(Infinity);
  const queue = new Queue();
  const reach = (node: number, stage: number) => {
    if (stage < stages[node]!) queue.push(node, (stages[node] = stage));
  };
  const run = (recipe: number, stage: number) => {
    const [shard, , , outputs] = recipes[recipe]!;
    const machine = machines[shard]!;
    const own = machineStage.get(machine);
    if (own === undefined) waiting.get(machine)!.push([recipe, stage]);
    else
      for (const output of outputs)
        for (const item of members(output)) reach(item, Math.max(stage, own, tiers[recipe]!));
  };
  for (let node = 0; node < size; node++) if (!made[node] && !groups.has(node)) reach(node, 0);
  recipes.forEach(([, , inputs], recipe) => {
    if (!inputs.length) run(recipe, 0);
  });
  const done = new Uint8Array(size);
  while (queue.size) {
    const node = queue.pop();
    if (done[node]) continue;
    done[node] = 1;
    const stage = stages[node]!;
    for (const group of listAt(groupsOf, node)) reach(group, stage);
    for (const machine of runs.get(node) ?? [])
      if (!machineStage.has(machine)) {
        machineStage.set(machine, stage);
        for (const [recipe, since] of waiting.get(machine)!) run(recipe, Math.max(since, stage));
      }
    for (const recipe of listAt(users, node)) if (--missing[recipe]! === 0) run(recipe, stage);
  }
  // Nothing leads to these, such as machines that are made in the world.
  for (const machine of waiting.keys())
    if (!machineStage.has(machine)) machineStage.set(machine, UNKNOWN);
  return Object.fromEntries(
    [...machineStage].filter(([, stage]) => stage).sort(([one], [other]) => (one < other ? -1 : 1)),
  );
}

if (process.argv[1]?.includes('build-machine-stages')) {
  const [chain, dataset] = await Promise.all([
    readChainData('public'),
    readPublishedDataset('public'),
  ]);
  const node = new Map(chain.graph.ids.map((id, index) => [id, index]));
  const crafters = new Map(
    dataset.recipeTypes.map((type) => [
      type.id,
      [
        type.defaultCrafter,
        ...type.singleblocks,
        ...type.multiblocks,
        ...(type.additionalCrafters ?? []),
      ].flatMap((crafter) => node.get(crafter?.id ?? '') ?? []),
    ]),
  );
  const first = new Map(dataset.recipeShards.map((shard) => [shard.id, shard.first]));
  const stages = machineStages({
    graph: { ...chain.graph, machines: chain.graph.machines! },
    tiers: chain.graph.recipes.map(
      ([shard, record]) =>
        dataset.recipes[first.get(chain.graph.shards[shard]!)! + record]!.gt?.voltageTier ?? 0,
    ),
    crafters,
    name: chain.name,
  });
  await writeFile(
    OUTPUT,
    `/** The stage of each machine by recipe type. Written by tools/build-machine-stages.ts. */
export const machineStages: Readonly<Record<string, number>> = ${JSON.stringify(stages, null, 2)};\n`,
  );
  console.log(`${Object.keys(stages).length} machines come after the start`);
}
