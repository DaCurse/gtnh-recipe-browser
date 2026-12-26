/**
 * Between the published shards and the values stored in a part. Everything left
 * out here follows from the rest and is put back by the matching `restore`.
 */
import { createHash } from 'node:crypto';
import { byPublishedOrder } from '../../src/lib/dataset/store/recordOrder';
import type { Shard } from './packDataset';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
type Row = Record<string, unknown>;
type List = { id: string; values: unknown[] };

const byId = (left: { id: string }, right: { id: string }) => byPublishedOrder(left.id, right.id);
const isGoodsList = (key: string) => key.toLowerCase().endsWith('goodsids');

export const tooltipId = (text: string) => digest(text).slice(0, 16);

/** Replaces values by key anywhere in a record and keeps the key order. */
function mapKeys(value: unknown, replace: (key: string, child: unknown) => unknown): unknown {
  if (Array.isArray(value)) return value.map((child) => mapKeys(child, replace));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => {
      const replaced = replace(key, child);
      return [key, replaced === undefined ? mapKeys(child, replace) : replaced];
    }),
  );
}

/** Replaces the icons in a record. Each belongs to the item that the object around it names. */
export function mapIcons(
  value: unknown,
  replace: (icon: unknown, goodsId: string | undefined) => unknown,
): unknown {
  if (Array.isArray(value)) return value.map((child) => mapIcons(child, replace));
  if (value === null || typeof value !== 'object') return value;
  const { id, goodsId = id } = value as { id?: string; goodsId?: string };
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      key === 'icon' && child !== null && child !== undefined
        ? replace(child, goodsId)
        : mapIcons(child, replace),
    ]),
  );
}

/** Puts shared lists back in place of their hashes. */
export function inlineRelations(records: readonly Row[], lists: readonly List[] = []): Row[] {
  const values = new Map(lists.map((list) => [list.id, list.values]));
  return records.map((record) =>
    record.listRefs
      ? {
          ...record,
          listRefs: Object.fromEntries(
            Object.entries(record.listRefs).map(([field, id]) => [
              field,
              values.get(id as string)!,
            ]),
          ),
        }
      : record,
  );
}

export function restoreRelations(records: readonly Row[], namespace: string) {
  const lists = new Map<string, unknown[]>();
  const restored = records.map((record) =>
    record.listRefs
      ? {
          ...record,
          listRefs: Object.fromEntries(
            Object.entries(record.listRefs as Record<string, unknown[]>).map(([field, values]) => {
              const id = digest(`${namespace}\0${JSON.stringify(values)}`).slice(0, 16);
              lists.set(id, values);
              return [field, id];
            }),
          ),
        }
      : record,
  );
  return { records: restored, lists: sortedLists(lists) };
}

const sortedLists = (lists: ReadonlyMap<string, unknown[]>): List[] =>
  [...lists].map(([id, values]) => ({ id, values })).sort(byId);

export function inlineSpecial(shard: Shard): Row {
  const values = new Map(((shard.lists ?? []) as List[]).map((list) => [list.id, list.values]));
  const rest = Object.fromEntries(Object.entries(shard).filter(([key]) => key !== 'lists'));
  return mapKeys(rest, (key, child) =>
    isGoodsList(key) && typeof child === 'string' ? values.get(child)! : undefined,
  ) as Row;
}

export function restoreSpecial(stored: Row): Shard {
  const lists = new Map<string, unknown[]>();
  const shard = mapKeys(stored, (key, child) => {
    if (!isGoodsList(key) || !Array.isArray(child)) return undefined;
    const encoded = JSON.stringify(child);
    if (encoded.length < 128) return child;
    const id = digest(`${String(stored.specialViewTypeId)}\0${encoded}`).slice(0, 16);
    lists.set(id, child);
    return id;
  }) as Shard;
  return { ...shard, lists: sortedLists(lists) };
}

/** The tooltips of a `goodsSearch` shard belong to the goods of the same prefix. */
export function restoreTooltips(goods: readonly Row[]): Array<{ id: string; text: string }> {
  const texts = new Set(goods.map(({ tooltipId: text }) => text).filter((text) => text !== null));
  return [...(texts as Set<string>)].map((text) => ({ id: tooltipId(text), text })).sort(byId);
}

export { byId };
