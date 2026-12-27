/** Reads what the topic pages need of one version in the store. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decode } from '@msgpack/msgpack';
import { ingredientGroupPreview } from '../../src/lib/catalog/catalogMaterialization';
import {
  prepareStoreCatalog,
  storedDetails,
  storedGroups,
} from '../../src/lib/dataset/store/storeCatalog';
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
import { NeiHandlerRegistry } from '../../src/lib/recipes/neiHandlerRegistry';
import type { CatalogEntry } from '../../src/lib/types';
import type { QuestPack, QuestVersions } from '../../src/lib/questbook/types';
import { minecraftHtmlPlainText } from '../../src/lib/ui/minecraftText';
import { openStore, storedVersions } from '../shared-store/storeFiles';

/** A quest that asks for items or fluids. */
export interface TopicQuest {
  asks: ReadonlySet<string>;
  /** What a main quest is about: it asks for its own icon. */
  about?: string;
}

export interface TopicDataset {
  datasetId: string;
  gtnhVersion: string;
  /** The number of items that the item list of the app has. */
  searchable: number;
  /** Names without formatting, in the order of the dataset. */
  names: ReadonlyMap<string, string>;
  details: ReadonlyMap<string, PackedGoodsDetail>;
  /** Items that the game is about to remove. Many have a replacement with the same name. */
  deprecated: ReadonlySet<string>;
  groups: ReadonlyMap<string, Pick<PackedGroup, 'id' | 'itemIds'>>;
  recipeTypes: readonly PackedRecipeType[];
  recipes: readonly PackedRecipe[];
  /** The number of the first recipe of each shard. */
  recipeShards: ReadonlyArray<{ id: string; first: number }>;
  /** Items and groups as in the app, with their icons. */
  entries: ReadonlyMap<string, CatalogEntry>;
  handlers: NeiHandlerRegistry;
  multiblocks: ReadonlyArray<{
    name: string;
    controller: string;
    /** The tab that shows it in the app. */
    handler: string;
    structure: Structure;
  }>;
  quests: readonly TopicQuest[];
}

/** A line of a tooltip such as `DEPRECATED - Controller will be removed in next major update!` */
const DEPRECATED = /^\W*(?:this item is )?deprecated\b/im;

export const isDeprecated = (tooltip: string | null | undefined) => DEPRECATED.test(tooltip ?? '');

/** The quest book of a version. Its files lie next to the store. */
async function readQuests(directory: string, gtnhVersion: string): Promise<TopicDataset['quests']> {
  const folder = join(directory, '../quests');
  const { versions } = JSON.parse(
    await readFile(join(folder, 'versions.json'), 'utf8'),
  ) as QuestVersions;
  const found = versions.find(({ version }) => version === gtnhVersion);
  if (!found) throw new Error(`No quest book for ${gtnhVersion}`);
  const { quests } = decode(gunzipSync(await readFile(join(folder, found.url)))) as QuestPack;
  return quests.flatMap(({ main, icon, tasks }) => {
    const asks = new Set(tasks.flatMap(({ items }) => items.map(({ goodsId }) => goodsId)));
    return asks.size
      ? [{ asks, ...(main && asks.has(icon.goodsId) && { about: icon.goodsId }) }]
      : [];
  });
}

async function readTopicDataset(directory: string, version: StoreVersion): Promise<TopicDataset> {
  const { reader, close } = openStore(directory, version);
  try {
    const { manifest, parts } = version;
    const start = (await reader.part('start')) as StartPart;
    const { goods, metadata } = start;
    const recipes: PackedRecipe[] = [];
    const recipeShards: Array<{ id: string; first: number }> = [];
    for (const { id, logicalId } of manifest.recipeShards) {
      recipeShards.push({ id, first: recipes.length });
      for (const recipe of ((await reader.part(logicalId)) as { recipes: PackedRecipe[] }).recipes)
        recipes.push(recipe);
    }
    const groups = new Map<string, PackedGroup>();
    for (const { logicalId } of manifest.ingredientGroupShards) {
      const part = (await reader.part(logicalId)) as { ingredientGroups: unknown[] };
      for (const group of storedGroups(part.ingredientGroups)) groups.set(group.id, group);
    }
    const catalog = prepareStoreCatalog(version, 'https://store.invalid/', start);
    const entries = new Map(catalog.resolved.entries.map((entry) => [entry.id, entry]));
    for (const { id, itemIds } of groups.values()) {
      const group = entries.get(id);
      if (group) entries.set(id, { ...group, ...ingredientGroupPreview(itemIds, entries) });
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
      searchable: manifest.totals.searchableEntries,
      names: new Map(
        goods.map(({ id, name }) => [id, minecraftHtmlPlainText(String(name)).trim()]),
      ),
      details,
      deprecated: new Set(
        [...entries.values()]
          .filter(({ rawTooltip }) => isDeprecated(rawTooltip))
          .map(({ id }) => id),
      ),
      groups,
      recipeTypes: metadata.flatMap(
        ({ recipeTypes }) => (recipeTypes as PackedRecipeType[] | undefined) ?? [],
      ),
      recipes,
      recipeShards,
      entries,
      handlers: new NeiHandlerRegistry(catalog.neiHandlers, catalog.neiSettings),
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
