/** Reads what the benchmark needs of the published version: the graph, names and recipe types. */
import { minecraftHtmlPlainText } from '../../src/lib/ui/minecraftText';
import {
  CHANCES_PART,
  GAINS_PART,
  RECYCLING_PART,
  VOLTAGES_PART,
  type ChainsPart,
  type ChancesPart,
  type GainsPart,
  type RecyclingPart,
  type VoltagesPart,
  type StartPart,
} from '../../src/lib/dataset/store/storeFormat';
import { chainGraphOf } from '../../src/lib/dataset/store/storeCatalog';
import type { ChainGraph, ChainReference } from '../../src/lib/finder/recipeChain';
import { openStore } from '../shared-store/storeFiles';
import { publishedVersion } from '../topic-pages/dataset';

export interface ChainData {
  graph: ChainGraph;
  name(node: number): string;
  members(node: number): readonly number[];
  machine(recipe: number): string;
  recipe(reference: ChainReference): number;
  /** An item by its ID or its name. Of several with one name, the one that most recipes have. */
  find(name: string): string;
}

export async function readChainData(folder: string): Promise<ChainData> {
  const { directory, version } = await publishedVersion(folder);
  const { reader, close } = openStore(directory, version);
  const { manifest } = version;
  const optional = async <T>(key: string) =>
    reader.has(key) ? ((await reader.part(key)) as T) : undefined;
  const graph = chainGraphOf(
    (await reader.part('chains')) as ChainsPart,
    manifest,
    await optional<ChancesPart>(CHANCES_PART),
    await optional<GainsPart>(GAINS_PART),
    await optional<RecyclingPart>(RECYCLING_PART),
    await optional<VoltagesPart>(VOLTAGES_PART),
  );
  const { goods } = (await reader.part('start')) as StartPart;
  await close();
  const names = new Map(
    goods.map(({ id, name }) => [id, minecraftHtmlPlainText(String(name)).trim()]),
  );
  const groups = new Map(graph.groups);
  const machines = manifest.recipeShards.map(({ recipeTypeId }) =>
    decodeURIComponent(recipeTypeId.split(':').at(-1)!),
  );
  const recipes = new Map<string, number>();
  const appearances = new Map<string, number>();
  graph.recipes.forEach(([shard, record, inputs, outputs], index) => {
    recipes.set(`${graph.shards[shard]}/${record}`, index);
    for (const node of new Set(
      [...inputs, ...outputs].flatMap((io) => [io, ...(groups.get(io) ?? [])]),
    ))
      appearances.set(graph.ids[node]!, (appearances.get(graph.ids[node]!) ?? 0) + 1);
  });
  const byName = new Map<string, string>();
  for (const [id, name] of names) {
    const other = byName.get(name);
    if (!other || (appearances.get(id) ?? 0) > (appearances.get(other) ?? 0)) byName.set(name, id);
  }
  return {
    graph,
    name: (node) => names.get(graph.ids[node]!) ?? graph.ids[node]!.replace(/^[og]:/, ''),
    members: (node) => groups.get(node) ?? [node],
    machine: (recipe) => machines[graph.recipes[recipe]![0]]!,
    recipe: ({ shardId, record }) => recipes.get(`${shardId}/${record}`)!,
    find: (name) => {
      const id = names.has(name) ? name : byName.get(name);
      if (!id) throw new Error(`No item is called ${name}`);
      return id;
    },
  };
}
