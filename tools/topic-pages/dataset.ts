/** Reads what the topic pages need of one version in the store. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decode } from '@msgpack/msgpack';
import { storedDetails, storedGroups } from '../../src/lib/dataset/store/storeCatalog';
import type { DetailsPart, StartPart, StoreVersion } from '../../src/lib/dataset/store/storeFormat';
import type {
  PackedGoodsDetail,
  PackedRecipe,
  PackedRecipeType,
} from '../../src/lib/dataset/datasetSchema';
import type { PackedGroup } from '../../src/lib/dataset/datasetSource';
import {
  LIBRARY_PART,
  MULTIBLOCKS_PART,
  structuresPart,
  type MultiblockIndex,
  type MultiblockLibrary,
  type MultiblockStructures,
} from '../../src/lib/multiblocks/format';
import { Structure } from '../../src/lib/multiblocks/structure';
import type { QuestPack, QuestVersions } from '../../src/lib/questbook/types';
import { minecraftHtmlPlainText } from '../../src/lib/ui/minecraftText';
import { openStore, storedVersions } from '../shared-store/storeFiles';

export interface TopicDataset {
  datasetId: string;
  gtnhVersion: string;
  /** Names without formatting, in the order of the dataset. */
  names: ReadonlyMap<string, string>;
  details: ReadonlyMap<string, PackedGoodsDetail>;
  groups: ReadonlyMap<string, Pick<PackedGroup, 'id' | 'itemIds'>>;
  recipeTypes: readonly PackedRecipeType[];
  recipes: readonly PackedRecipe[];
  multiblocks: ReadonlyArray<{
    name: string;
    controller: string;
    /** The tab that shows it in the app. */
    handler: string;
    structure: Structure;
  }>;
  /** The number of quests that ask for an item or fluid. */
  quests: ReadonlyMap<string, number>;
}

/** The quest book of a version. Its files lie next to the store. */
async function readQuests(directory: string, gtnhVersion: string): Promise<Map<string, number>> {
  const folder = join(directory, '../quests');
  const { versions } = JSON.parse(
    await readFile(join(folder, 'versions.json'), 'utf8'),
  ) as QuestVersions;
  const found = versions.find(({ version }) => version === gtnhVersion);
  if (!found) throw new Error(`No quest book for ${gtnhVersion}`);
  const { quests } = decode(gunzipSync(await readFile(join(folder, found.url)))) as QuestPack;
  const counts = new Map<string, number>();
  for (const { tasks } of quests)
    for (const id of new Set(tasks.flatMap(({ items }) => items.map(({ goodsId }) => goodsId))))
      counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}

async function readTopicDataset(directory: string, version: StoreVersion): Promise<TopicDataset> {
  const { reader, close } = openStore(directory, version);
  try {
    const { manifest, parts } = version;
    const { goods, metadata } = (await reader.part('start')) as StartPart;
    const recipes: PackedRecipe[] = [];
    for (const { logicalId } of manifest.recipeShards)
      for (const recipe of ((await reader.part(logicalId)) as { recipes: PackedRecipe[] }).recipes)
        recipes.push(recipe);
    const groups = new Map<string, PackedGroup>();
    for (const { logicalId } of manifest.ingredientGroupShards) {
      const part = (await reader.part(logicalId)) as { ingredientGroups: unknown[] };
      for (const group of storedGroups(part.ingredientGroups)) groups.set(group.id, group);
    }
    const details = new Map<string, PackedGoodsDetail>();
    for (const { key } of parts)
      if (key.startsWith('details-'))
        for (const [id, detail] of storedDetails((await reader.part(key)) as DetailsPart))
          details.set(id, detail);
    const { multiblocks } = (await reader.part(MULTIBLOCKS_PART)) as MultiblockIndex;
    const library = (await reader.part(LIBRARY_PART)) as MultiblockLibrary;
    const structures = new Map<string, Structure>();
    for (const group of new Set(multiblocks.map((multiblock) => multiblock.group)))
      for (const data of ((await reader.part(structuresPart(group))) as MultiblockStructures)
        .structures)
        structures.set(data.controller, new Structure(data, library));
    return {
      datasetId: manifest.datasetId,
      gtnhVersion: manifest.gtnhVersion,
      names: new Map(
        goods.map(({ id, name }) => [id, minecraftHtmlPlainText(String(name)).trim()]),
      ),
      details,
      groups,
      recipeTypes: metadata.flatMap(
        ({ recipeTypes }) => (recipeTypes as PackedRecipeType[] | undefined) ?? [],
      ),
      recipes,
      multiblocks: multiblocks.map(({ name, controller, handler }) => ({
        name,
        controller,
        handler,
        structure: structures.get(controller)!,
      })),
      quests: await readQuests(directory, manifest.gtnhVersion),
    };
  } finally {
    await close();
  }
}

/** The version that visitors get, which is the one the pages describe. */
export async function publishedVersion(folder: string) {
  const { rollout } = JSON.parse(await readFile(join(folder, 'versions-v8.json'), 'utf8')) as {
    rollout: { targetDatasetId: string };
  };
  const directory = join(folder, 'store');
  const stored = await storedVersions(directory);
  const found = stored.find(
    ({ version }) => version.manifest.datasetId === rollout.targetDatasetId,
  );
  if (!found) throw new Error(`${rollout.targetDatasetId} is not in ${directory}`);
  return { directory, version: found.version };
}

export async function readPublishedDataset(folder: string): Promise<TopicDataset> {
  const { directory, version } = await publishedVersion(folder);
  return readTopicDataset(directory, version);
}
