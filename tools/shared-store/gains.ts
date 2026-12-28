import type { PackedRecipe } from '../../src/lib/dataset/datasetSchema';
import type { ChainsPart, GainsPart } from '../../src/lib/dataset/store/storeFormat';

type Amounts = Map<string, number>;
interface Recipe {
  at: [shard: number, record: number];
  inputs: Amounts;
  outputs: Amounts;
}

const EMPTY_CELL = 'i:IC2:itemCellEmpty:0';
/** Leaves out what only rounding makes. */
const MORE = 1.001;

/** How much of everything a recipe takes or gives on average. */
function amounts(list: PackedRecipe['inputs']): Amounts {
  const result: Amounts = new Map();
  for (const { goodsId, amount, probability } of list)
    if (amount > 0 && probability > 0 && goodsId !== EMPTY_CELL)
      result.set(goodsId, (result.get(goodsId) ?? 0) + amount * probability);
  return result;
}

/**
 * The recipes that give more of an ingredient than they take, alone or with one that follows.
 * Europium oxide takes one europium and gives three, so the other two come from what is oxidized.
 */
export async function gainsPart<Asset>(
  assets: readonly Asset[],
  read: (asset: Asset) => Promise<unknown>,
  { groups }: Pick<ChainsPart, 'groups'>,
): Promise<GainsPart> {
  const members = new Map(groups.map((group) => [group.id, group.members]));
  const recipes: Recipe[] = [];
  for (const [shard, asset] of assets.entries()) {
    const { recipes: records } = (await read(asset)) as { recipes: PackedRecipe[] };
    records.forEach(({ inputs, outputs }, record) =>
      recipes.push({ at: [shard, record], inputs: amounts(inputs), outputs: amounts(outputs) }),
    );
  }
  /** The recipes that take nothing but this item, with how many of it. */
  const alone = new Map<string, Array<{ recipe: Recipe; takes: number }>>();
  for (const recipe of recipes) {
    if (recipe.inputs.size !== 1) continue;
    const [[input, takes]] = recipe.inputs as unknown as [[string, number]];
    for (const item of members.get(input) ?? [input])
      if (alone.has(item)) alone.get(item)!.push({ recipe, takes });
      else alone.set(item, [{ recipe, takes }]);
  }
  const gains: GainsPart['gains'] = [];
  for (const first of recipes) {
    if (first.inputs.size < 2) continue;
    for (const [input, takes] of first.inputs)
      for (const item of members.get(input) ?? [input]) {
        if ((first.outputs.get(item) ?? 0) > takes * MORE)
          gains.push({ item, first: first.at, last: first.at });
        for (const [between, made] of first.outputs)
          for (const last of alone.get(between) ?? [])
            if ((made / last.takes) * (last.recipe.outputs.get(item) ?? 0) > takes * MORE)
              gains.push({ item, first: first.at, last: last.recipe.at });
      }
  }
  return { gains };
}
