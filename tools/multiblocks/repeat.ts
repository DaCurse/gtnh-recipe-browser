/** Finds the level that a long slider adds again and again. */

/** Fewer equal levels in a row could be there for another reason. */
const SHORTEST = 5;

/**
 * The middle of the longest stretch of equal levels, where blocks that connect to those around them
 * look the same too. The last of these blocks can look different, because others follow. Undefined if a
 * multiblock has no such stretch. The first grid has the blocks.
 */
export function repeatedLevel(
  [width, height, depth]: readonly [number, number, number],
  grids: readonly Uint16Array[],
): { level: number; last: number } | undefined {
  const layer = width * depth;
  const levels = Array.from({ length: height }, (_, level) =>
    grids.map((grid) => grid.subarray(level * layer, (level + 1) * layer).join()).join('|'),
  );
  const empty = grids.map(() => new Uint16Array(layer).join()).join('|');
  let best = { from: 0, length: 0 };
  for (let from = 0; from < height;) {
    let length = 1;
    while (levels[from + length] === levels[from]) length++;
    if (levels[from] !== empty && length > best.length) best = { from, length };
    from += length;
  }
  if (best.length < SHORTEST) return undefined;
  const level = best.from + (best.length >> 1);
  const next = best.from + best.length;
  const blocks = (level: number) => grids[0]!.subarray(level * layer, (level + 1) * layer).join();
  return { level, last: next < height && blocks(next) === blocks(level) ? next : level };
}
