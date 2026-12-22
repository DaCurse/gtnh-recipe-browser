/**
 * NEI's recipe screen, as one list of handler tabs.
 *
 * Rules follow NotEnoughItems 2.8.176-GTNH (the jar in GTNH 2.9.x):
 *
 * - Which handlers appear: those with at least one recipe for the item that
 *   are not hidden (`RecipeHandlerQuery.getRecipeHandlersParallel`, filtered by
 *   `numRecipes() > 0` and `hiddenhandlers.cfg`).
 * - Order: query order is serial handlers, then parallel ones, each in
 *   registration order. The result is stable-sorted by
 *   `NEIClientConfig.HANDLER_COMPARATOR` (handlerordering.csv, default 0).
 *   The capture stores that query position as `craftingRank` / `usageRank`.
 * - First tab: `GuiRecipe.openTargetRecipe` opens index 0.
 * - Usages of a catalyst: `getUsageAndCatalystHandler` replaces that
 *   handler's usages with all of its recipes when JEI-style catalysts are on.
 * - Icon: HandlerInfo image, else item, else the first two characters of
 *   `getRecipeName()` (`GuiRecipeTab.drawForeground`). Tooltip: tab name.
 *
 * Datasets exported before the registry capture have no handlers. They keep
 * the browser's earlier order (recipe types in load order, then special
 * views), reported as `legacy-tab-order`.
 */
import { parseMinecraftCodes } from '../ui/minecraftText';
import type { PackedNeiHandler } from '../dataset/datasetSchema';

export type NeiDirection = 'recipes' | 'usages';

export interface NeiTabSource {
  /** Handler ID, or a recipe type / special view ID without a registry. */
  key: string;
  count: number;
  /** True when the tab lists the handler's recipes because the item is its catalyst. */
  catalyst?: boolean;
}

export interface NeiTab extends NeiTabSource {
  label: string;
  handler?: PackedNeiHandler;
  iconGoodsId?: string;
  glyph: string;
}

export type NeiTabOrder = 'nei-registry' | 'legacy-tab-order';

// GTNEIDefaultHandler checks OrePrefixes.mFamiliarPrefixes in both directions.
// These are extra query targets, never substitutions for a displayed ingredient.
export function familiarMaterialGroups(oreIds: readonly string[]): string[] {
  const result = new Set<string>();
  for (const id of oreIds) {
    const match = /^o:(ingot|nugget|dustTiny|dustSmall|dust)([A-Z].*)$/.exec(id);
    if (!match) continue;
    const [, prefix, material] = match;
    const family =
      prefix === 'ingot' || prefix === 'nugget'
        ? ['ingot', 'nugget']
        : ['dust', 'dustTiny', 'dustSmall'];
    for (const other of family) {
      if (other !== prefix) result.add('o:' + other + material);
    }
  }
  return [...result];
}

export class NeiHandlerRegistry {
  readonly handlers: readonly PackedNeiHandler[];
  readonly jeiStyleRecipeCatalysts: boolean;
  private readonly byId = new Map<string, PackedNeiHandler>();
  private readonly byRecipeType = new Map<string, PackedNeiHandler>();
  private readonly bySpecialView = new Map<string, PackedNeiHandler>();
  private readonly byCatalyst = new Map<string, PackedNeiHandler[]>();

  constructor(
    handlers: readonly PackedNeiHandler[] | undefined,
    settings?: { jeiStyleRecipeCatalysts: number },
  ) {
    this.handlers = handlers ?? [];
    this.jeiStyleRecipeCatalysts = (settings?.jeiStyleRecipeCatalysts ?? 0) !== 0;
    for (const handler of this.handlers) {
      this.byId.set(handler.id, handler);
      if (handler.specialViewTypeId) this.bySpecialView.set(handler.specialViewTypeId, handler);
      // Category handlers share their map's type; the type belongs to the map handler.
      if (!handler.gtCategory || handler.gtCategory === handler.gtRecipeMap)
        for (const typeId of handler.recipeTypeIds) this.byRecipeType.set(typeId, handler);
      for (const goodsId of handler.catalystGoodsIds) {
        const list = this.byCatalyst.get(goodsId);
        if (list) list.push(handler);
        else this.byCatalyst.set(goodsId, [handler]);
      }
    }
  }

  get available(): boolean {
    return this.handlers.length > 0;
  }

  get order(): NeiTabOrder {
    return this.available ? 'nei-registry' : 'legacy-tab-order';
  }

  handler(id: string): PackedNeiHandler | undefined {
    return this.byId.get(id);
  }

  /** The handler that shows a recipe: its GT category handler, else its type's handler. */
  handlerForRecipe(recipe: {
    neiHandlerId?: string;
    typeId?: string;
  }): PackedNeiHandler | undefined {
    if (recipe.neiHandlerId) return this.byId.get(recipe.neiHandlerId);
    return recipe.typeId ? this.byRecipeType.get(recipe.typeId) : undefined;
  }

  handlerForSpecialView(viewTypeId: string): PackedNeiHandler | undefined {
    return this.bySpecialView.get(viewTypeId);
  }

  /** HighTemperatureGasCooledReactorRecipeMapFrontend.itemInputsGetter
   * exposes the first input, shells and fuel. HTGRLoader's control circuit
   * stays in the machine recipe but is absent from NEI's positioned stacks. */
  acceptsUsage(recipe: { neiHandlerId?: string; typeId?: string }, goodsId: string): boolean {
    return (
      !goodsId.startsWith('i:gregtech:gt.integrated_circuit:') ||
      this.handlerForRecipe(recipe)?.gtRecipeMap !== 'kubatech.htgrrecipes'
    );
  }

  /** Handlers whose Usages list every recipe when this goods is looked up. */
  catalystHandlers(goodsId: string, direction: NeiDirection): PackedNeiHandler[] {
    if (direction !== 'usages' || !this.jeiStyleRecipeCatalysts) return [];
    return (this.byCatalyst.get(goodsId) ?? []).filter(
      (handler) => handler.usageRank !== undefined && !handler.hidden,
    );
  }

  /**
   * NEI's tab list for one item and direction. Sources with a zero count,
   * hidden handlers and handlers that don't answer in that direction are
   * dropped, then the rest are ordered like `getRecipeHandlersParallel`.
   */
  tabs(direction: NeiDirection, sources: readonly NeiTabSource[]): NeiTab[] {
    const rank = (handler: PackedNeiHandler) =>
      direction === 'recipes' ? handler.craftingRank : handler.usageRank;
    const counts = new Map<string, NeiTabSource>();
    for (const source of sources) {
      if (source.count <= 0) continue;
      const previous = counts.get(source.key);
      counts.set(
        source.key,
        previous
          ? {
              key: source.key,
              count: previous.count + source.count,
              catalyst: previous.catalyst || source.catalyst,
            }
          : source,
      );
    }
    return [...counts.values()]
      .flatMap((source): NeiTab[] => {
        const handler = this.byId.get(source.key);
        const position = handler ? rank(handler) : undefined;
        if (!handler || handler.hidden || position === undefined) return [];
        if (handler.recipesOnly && direction === 'usages' && !source.catalyst) return [];
        return [
          {
            ...source,
            handler,
            label: parseMinecraftCodes(handler.name).plainText,
            iconGoodsId: handler.iconGoodsId,
            glyph: handler.glyph,
          },
        ];
      })
      .sort(
        (left, right) =>
          left.handler!.order - right.handler!.order ||
          rank(left.handler!)! - rank(right.handler!)!,
      );
  }
}
