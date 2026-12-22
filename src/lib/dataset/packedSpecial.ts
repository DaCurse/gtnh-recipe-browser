import type { PackedSpecialRecord, PackedSpecialShard } from './datasetSchema';
import { assetDigest } from './integrity';
import type { PackedRelationList } from './packedRelations';

/** A record as stored: derivable fields left out, long goods lists by reference. */
export type CompactSpecialRecord = Record<string, unknown> & { id: string; category: string };

/** Shorter lists cost less in place than a reference and a list record. */
const MIN_LIST_BYTES = 128;

const isGoodsList = (key: string) => key.toLowerCase().endsWith('goodsids');

function mapGoodsLists(value: unknown, replace: (list: unknown) => unknown): unknown {
  if (Array.isArray(value)) return value.map((child) => mapGoodsLists(child, replace));
  if (value === null || typeof value !== 'object' || value instanceof Uint8Array) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      isGoodsList(key) && (Array.isArray(child) || typeof child === 'string')
        ? replace(child)
        : mapGoodsLists(child, replace),
    ]),
  );
}

function derivedFields(record: { id?: unknown; category?: unknown }) {
  return {
    recipesLookupId: `special:${String(record.id)}:recipes`,
    usagesLookupId: `special:${String(record.id)}:usages`,
    serviceIconId: `service:${String(record.category)}`,
  };
}

function bothDirections(record: { productionGoodsIds?: unknown; usageGoodsIds?: unknown }) {
  const { productionGoodsIds, usageGoodsIds } = record;
  if (!Array.isArray(productionGoodsIds) || !Array.isArray(usageGoodsIds)) return undefined;
  return [...new Set([...productionGoodsIds, ...usageGoodsIds] as string[])].sort();
}

/**
 * NEI pages name the same goods in their slots, both directions, the combined
 * list and the search text, and many pages share one list of alternatives.
 * Whether a list is stored by reference depends only on the list itself, so an
 * unchanged record keeps its bytes when others in the shard change.
 */
export function compactSpecialRecords(
  viewTypeId: string,
  records: readonly PackedSpecialRecord[],
): { records: CompactSpecialRecord[]; lists: PackedRelationList[] } {
  const lists = new Map<string, string[]>();
  const intern = (list: unknown): unknown => {
    if (!Array.isArray(list)) throw new Error(`${viewTypeId}: goods list is not a list`);
    const encoded = JSON.stringify(list);
    if (encoded.length < MIN_LIST_BYTES) return list;
    const id = assetDigest(new TextEncoder().encode(`${viewTypeId}\0${encoded}`)).slice(0, 16);
    const previous = lists.get(id);
    if (previous && JSON.stringify(previous) !== encoded)
      throw new Error('Goods list fingerprint collision');
    lists.set(id, list as string[]);
    return id;
  };
  const compact = records.map((record) => {
    const value: Record<string, unknown> = { ...record };
    for (const [key, derived] of Object.entries(derivedFields(record)))
      if (value[key] === derived) delete value[key];
    if (JSON.stringify(bothDirections(record)) === JSON.stringify(record.goodsIds))
      delete value.goodsIds;
    // Searches already read the goods IDs from their own field.
    const goods = new Set(record.goodsIds);
    value.searchText = record.searchText
      .split(' ')
      .filter((word) => !goods.has(word))
      .join(' ');
    return mapGoodsLists(value, intern) as CompactSpecialRecord;
  });
  return {
    records: compact,
    lists: [...lists]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([id, values]) => ({ id, values })),
  };
}

/** Restore the full records. Lists are shared between them, so treat them as read-only. */
export function expandSpecialRecords(
  records: readonly CompactSpecialRecord[],
  lists: readonly PackedRelationList[] = [],
): PackedSpecialRecord[] {
  const values = new Map(lists.map((list) => [list.id, list.values]));
  return records.map((stored) => {
    const record = mapGoodsLists(stored, (list) => {
      if (typeof list !== 'string') return list;
      const goods = values.get(list);
      if (!goods) throw new Error(`${stored.id}: missing goods list ${list}`);
      return goods;
    }) as Partial<PackedSpecialRecord>;
    const goodsIds = record.goodsIds ?? bothDirections(record);
    return {
      ...derivedFields(record),
      ...record,
      ...(goodsIds ? { goodsIds } : {}),
    } as PackedSpecialRecord;
  });
}

/** The records of a shard in either stored form. */
export function specialShardRecords(
  shard: Pick<PackedSpecialShard, 'schemaVersion' | 'records' | 'lists'>,
): PackedSpecialRecord[] {
  return shard.schemaVersion === 6 && Array.isArray(shard.records)
    ? expandSpecialRecords(shard.records, shard.lists)
    : shard.records;
}
