import { catalogRegistryKey } from '../src/lib/catalog/catalogOrder';
import type { DecodedRepository } from './pack-builder/model';
import type { GeneratedPackManifest } from './pack-builder/manifest';

/** What the game said about its item types, by registry name. Older exports lack it. */
interface ItemTypes {
  itemSubtypes?: readonly string[];
  itemBlocks?: readonly string[];
}

/**
 * Inclusive ranges of the numbers that belong to blocks. A range runs on until
 * an item type that is no block, so numbers nothing uses don't split it.
 */
function blockRanges(
  ids: ReadonlyMap<string, number>,
  itemBlocks: readonly string[],
): Array<[number, number]> {
  const blocks = new Set(itemBlocks.map((name) => `i:${name}`).filter((key) => ids.has(key)));
  if (!blocks.size) throw new Error('The export names no block that is in the dataset');
  const items = [...ids].filter(([key]) => key.startsWith('i:')).sort(([, a], [, b]) => a - b);
  const ranges: Array<[number, number]> = [];
  let open = false;
  for (const [key, id] of items) {
    const block = blocks.has(key);
    if (block && open) ranges.at(-1)![1] = id;
    else if (block) ranges.push([id, id]);
    open = block;
  }
  for (const [key, id] of items)
    if (ranges.some(([from, to]) => from <= id && id <= to) !== blocks.has(key))
      throw new Error(`The block ranges are wrong about ${key} (number ${id})`);
  return ranges;
}

export function buildCatalogOrder(
  source: DecodedRepository,
  manifest: GeneratedPackManifest,
  { itemSubtypes, itemBlocks }: ItemTypes = {},
): string {
  const ids = new Map<string, number>();
  for (const item of [...source.items, ...source.fluids]) {
    const key = catalogRegistryKey(item.id);
    const previous = ids.get(key);
    if (
      !Number.isSafeInteger(item.numericId) ||
      item.numericId < 0 ||
      (previous !== undefined && previous !== item.numericId)
    )
      throw new Error(`Conflicting registry ID: ${key}`);
    ids.set(key, item.numericId);
  }
  return JSON.stringify({
    schemaVersion: 1,
    datasetId: manifest.datasetId,
    sourceDataSha256: manifest.source.dataSha256,
    registryIds: Object.fromEntries([...ids].sort(([a], [b]) => a.localeCompare(b))),
    ...(itemSubtypes && {
      subtypes: itemSubtypes.map((name) => `i:${name}`).filter((key) => ids.has(key)),
    }),
    ...(itemBlocks && { blocks: blockRanges(ids, itemBlocks) }),
  });
}
