import { expandRelations } from '../../src/lib/dataset/packedRelations';
import type { ChainGraph } from '../../src/lib/finder/recipeChain';
import type {
  PackedCatalogGoods,
  PackedIngredientGroupsShard,
  PackedRecipe,
} from '../../src/lib/dataset/datasetSchema';
import type { GeneratedPackManifest, ImmutableAsset } from '../pack-builder/manifest';

/** Which goods every recipe uses and makes. */
export async function chainGraph(
  manifest: GeneratedPackManifest,
  read: (asset: ImmutableAsset) => Promise<unknown>,
): Promise<ChainGraph> {
  const ids: string[] = [];
  const byId = new Map<string, number>();
  const add = (id: string) => {
    let index = byId.get(id);
    if (index === undefined) {
      index = ids.length;
      ids.push(id);
      byId.set(id, index);
    }
    return index;
  };
  for (const asset of manifest.catalogAssets.filter((asset) => asset.role === 'goods')) {
    const value = (await read(asset)) as PackedCatalogGoods;
    for (const goods of value.goods) add(goods.id);
  }
  const groups: ChainGraph['groups'] = [];
  for (const asset of manifest.ingredientGroupShards) {
    const value = (await read(asset)) as PackedIngredientGroupsShard;
    for (const group of expandRelations(value.ingredientGroups, value.lists))
      groups.push([
        add(group.id),
        group.itemIds.map((id) => {
          const member = byId.get(id);
          if (member === undefined) throw new Error(`Unknown member ${id}`);
          return member;
        }),
      ]);
  }
  const recipes: ChainGraph['recipes'] = [];
  const seen = new Set<string>();
  for (const [shard, asset] of manifest.recipeShards.entries()) {
    const value = (await read(asset)) as { recipes: PackedRecipe[]; logicalId: string };
    if (value.logicalId !== asset.logicalId || value.recipes.length !== asset.recipeCount)
      throw new Error('Recipe shard mismatch');
    const nodes = (ios: PackedRecipe['inputs']) => [
      ...new Set(
        ios.map((io) => {
          const id = byId.get(io.goodsId);
          if (id === undefined) throw new Error(`Unknown recipe node ${io.goodsId}`);
          return id;
        }),
      ),
    ];
    value.recipes.forEach((recipe, record) => {
      if (
        [...recipe.inputs, ...recipe.outputs].some(
          (io) =>
            !Number.isFinite(io.amount) ||
            io.amount < 0 ||
            !Number.isFinite(io.probability) ||
            io.probability < 0 ||
            io.probability > 1,
        )
      )
        throw new Error('Invalid recipe quantity/probability');
      if (seen.has(recipe.id)) throw new Error('Duplicate recipe');
      seen.add(recipe.id);
      recipes.push([
        shard,
        record,
        nodes(recipe.inputs.filter((io) => io.amount > 0)),
        nodes(recipe.outputs.filter((io) => io.amount > 0 && io.probability > 0)),
        nodes(recipe.inputs.filter((io) => io.amount === 0)),
      ]);
    });
  }
  if (seen.size !== manifest.totals.recipes) throw new Error('Incomplete recipe chain graph');
  return { ids, groups, shards: manifest.recipeShards.map((asset) => asset.id), recipes };
}
