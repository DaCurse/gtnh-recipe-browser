/**
 * Records are published in the order of their IDs, which are mostly random
 * hashes. The store keeps similar records together instead, because they
 * compress better that way. Sorting by ID brings the published order back.
 */
const RECORD_LISTS = ['recipes', 'records', 'ingredientGroups'];
/** Enough to tell most records apart. */
const COMPARED_GOODS = 24;

type Row = Record<string, unknown> & { id: string };

/** Orders IDs the same way in every language that a browser or PC is set to. */
export const byPublishedOrder = new Intl.Collator('en').compare;

/** Numbers of the goods in a record, inputs first. */
function goodsIn(record: unknown, numbers: ReadonlyMap<string, number>): number[] {
  const found: number[] = [];
  const visit = (value: unknown) => {
    if (found.length >= COMPARED_GOODS) return;
    if (typeof value === 'string') {
      const number = numbers.get(value);
      if (number !== undefined) found.push(number);
    } else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  };
  visit(record);
  return found;
}

function compareNumbers(left: readonly number[], right: readonly number[]): number {
  for (let index = 0; index < Math.min(left.length, right.length); index++)
    if (left[index] !== right[index]) return left[index]! - right[index]!;
  return left.length - right.length;
}

function mapLists(part: unknown, sort: (rows: Row[]) => Row[]): unknown {
  if (!part || typeof part !== 'object') return part;
  return Object.fromEntries(
    Object.entries(part).map(([key, value]) => [
      key,
      RECORD_LISTS.includes(key) && Array.isArray(value) ? sort(value as Row[]) : value,
    ]),
  );
}

export function groupSimilarRecords(part: unknown, numbers: ReadonlyMap<string, number>): unknown {
  return mapLists(part, (rows) =>
    rows
      .map((row) => ({ row, goods: goodsIn(row, numbers) }))
      .sort(
        (left, right) =>
          compareNumbers(left.goods, right.goods) || byPublishedOrder(left.row.id, right.row.id),
      )
      .map(({ row }) => row),
  );
}

export function restoreRecordOrder(part: unknown): unknown {
  return mapLists(part, (rows) =>
    [...rows].sort((left, right) => byPublishedOrder(left.id, right.id)),
  );
}
