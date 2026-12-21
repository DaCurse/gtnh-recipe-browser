/**
 * Link the runtime NEI handler registry to the browser's recipe types,
 * special views and individual GT recipes.
 *
 * The registry (BrowserNeiRegistryCapture.java → nei_registry.py) is NEI's own
 * list of handlers. NESQL exports recipes per recipe type instead, so each
 * type has to be tied to the handler that draws it in NEI:
 *
 * - GT recipe maps: the handler whose default RecipeCategory belongs to the
 *   map and whose tab name equals the type's localized name.
 * - GT category handlers (recycling, molding, …): the parent map's recipes
 *   whose runtime fingerprint (duration, EU/t, item outputs, fluids) appears
 *   in that category. They are tagged per recipe with `neiHandlerId`.
 * - Other NESQL types: the explicit class table in nei_registry.py.
 * - Special views: their `specialViewTypeId`.
 */
import type { GtRecipeCategorySource, NeiHandlerSource } from '../data-export/special';
import type { DecodedRecipe, DecodedRepository } from './model';

export interface PackedNeiHandler extends NeiHandlerSource {
  recipeTypeIds: string[];
}

export interface NeiHandlerLinkReport {
  unlinkedGtHandlers: string[];
  unlinkedRecipeTypes: string[];
  categoryRecipes: Record<string, { expected: number; matched: number; ambiguous: number }>;
}

function decodeTypeName(recipeTypeId: string): { name: string } {
  const [, , ...name] = recipeTypeId.split(':');
  return { name: decodeURIComponent(name.join(':')) };
}

function fingerprint(
  duration: number,
  eut: number,
  outputs: ReadonlyArray<readonly [string, number]>,
  fluidInputs: ReadonlyArray<readonly [string, number]>,
  fluidOutputs: ReadonlyArray<readonly [string, number]>,
): string {
  const list = (values: ReadonlyArray<readonly [string, number]>) =>
    values
      .map(([id, amount]) => `${id}*${amount}`)
      .sort()
      .join(',');
  return `${duration}|${eut}|${list(outputs)}|${list(fluidInputs)}|${list(fluidOutputs)}`;
}

function recipeFingerprint(recipe: DecodedRecipe): string {
  const pairs = (kind: 'item' | 'fluid', side: DecodedRecipe['inputs']) =>
    side.filter((io) => io.kind === kind).map((io) => [io.goodsId, io.amount] as const);
  return fingerprint(
    recipe.gt?.durationTicks ?? 0,
    recipe.gt?.voltage ?? 0,
    pairs('item', recipe.outputs),
    pairs('fluid', recipe.inputs),
    pairs('fluid', recipe.outputs),
  );
}

export function linkNeiHandlers(
  handlers: readonly NeiHandlerSource[],
  categories: readonly GtRecipeCategorySource[],
  repository: DecodedRepository,
): {
  handlers: PackedNeiHandler[];
  recipeHandlerIds: Map<string, string>;
  report: NeiHandlerLinkReport;
} {
  const report: NeiHandlerLinkReport = {
    unlinkedGtHandlers: [],
    unlinkedRecipeTypes: [],
    categoryRecipes: {},
  };
  const typeIds = new Set(repository.recipeTypes.map((type) => type.id));
  // GT maps by localized name. NESQL names a few maps by their unlocalized
  // name and files GT's Compressor map under avaritia, so the mod is not used;
  // types claimed by the explicit table are excluded instead.
  const explicit = new Set(handlers.flatMap((handler) => handler.recipeTypeIds ?? []));
  const gtTypesByName = new Map<string, string[]>();
  for (const type of repository.recipeTypes) {
    if (explicit.has(type.id)) continue;
    const { name } = decodeTypeName(type.id);
    gtTypesByName.set(name, [...(gtTypesByName.get(name) ?? []), type.id]);
  }
  const linked = new Set<string>();
  const mapTypes = new Map<string, string[]>();
  const packed: PackedNeiHandler[] = handlers.map((handler) => {
    const rest = handler;
    const gtRecipeMap = handler.gtRecipeMap;
    let recipeTypeIds = (handler.recipeTypeIds ?? []).filter((id) => typeIds.has(id));
    if (gtRecipeMap && handler.gtCategory === gtRecipeMap) {
      recipeTypeIds =
        gtTypesByName.get(handler.name) ??
        gtTypesByName.get(handler.recipeName) ??
        gtTypesByName.get(gtRecipeMap) ??
        [];
      if (recipeTypeIds.length !== 1) {
        if (handler.allRecipes > 0 && !handler.hidden) report.unlinkedGtHandlers.push(handler.id);
        recipeTypeIds = recipeTypeIds.length > 1 ? [] : recipeTypeIds;
      } else mapTypes.set(gtRecipeMap, recipeTypeIds);
    }
    for (const id of recipeTypeIds) linked.add(id);
    return { ...rest, recipeTypeIds };
  });

  // GT category handlers share their parent map's recipe type; tag recipes.
  const recipeHandlerIds = new Map<string, string>();
  const handlerByCategory = new Map(
    handlers
      .filter((handler) => handler.gtCategory && handler.gtCategory !== handler.gtRecipeMap)
      .map((handler) => [handler.gtCategory!, handler]),
  );
  const recipesByType = new Map<string, DecodedRecipe[]>();
  const members = new Map(
    [...repository.oreDictionaries, ...repository.ingredientGroups].map((group) => [
      group.id,
      new Set(group.itemIds),
    ]),
  );
  for (const recipe of repository.recipes) {
    const list = recipesByType.get(recipe.recipeTypeId);
    if (list) list.push(recipe);
    else recipesByType.set(recipe.recipeTypeId, [recipe]);
  }
  for (const category of categories) {
    const handler = handlerByCategory.get(category.category);
    const parentTypes = mapTypes.get(category.recipeMap);
    const entry = { expected: category.recipes.length, matched: 0, ambiguous: 0 };
    report.categoryRecipes[category.category] = entry;
    if (!handler || !parentTypes) continue;
    const wanted = new Map<string, GtRecipeCategorySource['recipes']>();
    for (const recipe of category.recipes) {
      if (recipe.hidden) continue;
      const key = fingerprint(
        recipe.duration,
        recipe.eut,
        recipe.itemOutputs,
        recipe.fluidInputs,
        recipe.fluidOutputs,
      );
      const candidates = wanted.get(key) ?? [];
      candidates.push(recipe);
      wanted.set(key, candidates);
    }
    const target = packed.find((value) => value.id === handler.id)!;
    target.recipeTypeIds = [...parentTypes];
    for (const typeId of parentTypes) {
      const byKey = new Map<string, DecodedRecipe[]>();
      for (const recipe of recipesByType.get(typeId) ?? []) {
        const key = recipeFingerprint(recipe);
        const list = byKey.get(key);
        if (list) list.push(recipe);
        else byKey.set(key, [recipe]);
      }
      for (const [key, candidates] of wanted) {
        const matches = byKey.get(key) ?? [];
        const ambiguous = matches.length > candidates.length;
        if (ambiguous) entry.ambiguous += matches.length - candidates.length;
        for (const recipe of matches) {
          // Different inputs can recycle to the same output at the same cost.
          // Keep the ordinary recipe in its map when only the recycler matches.
          if (ambiguous) {
            const inputs = recipe.inputs.filter((input) => input.kind !== 'fluid');
            const sameInputs = candidates.some((candidate) => {
              const remaining = [...inputs];
              if (candidate.itemInputs.length !== remaining.length) return false;
              for (const [id, amount] of candidate.itemInputs) {
                const index = remaining.findIndex(
                  (input) =>
                    input.amount === amount &&
                    (input.goodsId === id || members.get(input.goodsId)?.has(id)),
                );
                if (index < 0) return false;
                remaining.splice(index, 1);
              }
              return true;
            });
            if (!sameInputs) continue;
          }
          recipeHandlerIds.set(recipe.id, handler.id);
          entry.matched++;
        }
      }
    }
  }
  report.unlinkedRecipeTypes = repository.recipeTypes
    .map((type) => type.id)
    .filter((id) => !linked.has(id) && (recipesByType.get(id)?.length ?? 0) > 0);
  return { handlers: packed, recipeHandlerIds, report };
}
