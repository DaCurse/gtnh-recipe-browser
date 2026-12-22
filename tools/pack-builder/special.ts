/**
 * Pack-builder facade for the maintained browser-nei-special.json contract.
 *
 * The exporter-side validator lives in tools/data-export/special.ts so the
 * disposable overlay and the pack builder cannot silently drift apart. This
 * file only adds pack-oriented helpers and compatibility aliases for callers
 * that work exclusively with tools/pack-builder.
 */

import {
  canonicalizeSpecialData,
  serializeSpecialData,
  specialGoodsIds,
  type SpecialData,
} from '../data-export/special';
import type { DecodedRepository } from './model';

export { buildSpecialViewTypes } from '../data-export/special';

export type { SpecialData, SpecialRecord } from '../data-export/special';

/** Name used by the pack builder for the canonical sidecar type. */
export type BrowserNeiSpecialData = SpecialData;

/** Parse UTF-8 JSON or a parsed sidecar and canonicalize it. */
export function parseBrowserNeiSpecial(value: unknown): SpecialData {
  if (typeof value === 'string') {
    try {
      return canonicalizeSpecialData(JSON.parse(value) as unknown);
    } catch (error) {
      if (error instanceof SyntaxError)
        throw new Error(`Special data JSON: ${error.message}`, { cause: error });
      throw error;
    }
  }
  if (value instanceof Uint8Array || value instanceof ArrayBuffer) {
    const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
    return parseBrowserNeiSpecial(new TextDecoder().decode(bytes));
  }
  return canonicalizeSpecialData(value);
}

/** Compatibility alias for pack callers that use a normalize verb. */
export const normalizeBrowserNeiSpecial = canonicalizeSpecialData;

/** Canonical JSON bytes used for the immutable sidecar digest and revision. */
export function canonicalSpecialDataJson(data: SpecialData): string {
  return serializeSpecialData(data);
}

const ASPECT_LIST = 'Item aspects';

/**
 * Keep goods out of search that NEI's item panel does not list and that only
 * a NEI page shows, such as the thousands of facades. They stay reachable from
 * those pages. The list of an item's aspects is stored as a recipe but does not
 * count as one: nearly every item has it. Goods with recipes, containers or an ore dictionary keep the
 * catalog policy in docs/browser-catalog-policy.md.
 */
export function hideUnlistedGoods(data: SpecialData, repository: DecodedRepository): number {
  const unlisted = new Set(data.unlistedGoods);
  if (!unlisted.size) return 0;
  const connected = new Set(repository.oreDictionaries.flatMap((group) => group.itemIds));
  const aspects = new Set(
    repository.recipeTypes.filter((type) => type.name === ASPECT_LIST).map((type) => type.id),
  );
  const listings = new Set(
    repository.recipes.filter((recipe) => aspects.has(recipe.recipeTypeId)).map(({ id }) => id),
  );
  let hidden = 0;
  for (const item of repository.items) {
    if (!item.searchable || !unlisted.has(item.id) || connected.has(item.id)) continue;
    if (item.productionRecipeIds.length || item.container) continue;
    if (item.usageRecipeIds.some((id) => !listings.has(id))) continue;
    item.searchable = false;
    hidden++;
  }
  return hidden;
}

/** Reject every sidecar goods reference absent from processed format-v5 goods. */
export function validateSpecialGoodsReferences(
  data: SpecialData,
  goodsIds: ReadonlySet<string>,
): void {
  const missing = specialGoodsIds(data).filter((id) => !goodsIds.has(id));
  if (missing.length > 0) {
    throw new Error(`Special data references unresolved goods IDs: ${missing.join(', ')}`);
  }
}

export { specialGoodsForDirection } from '../../src/lib/special/specialMatching';
