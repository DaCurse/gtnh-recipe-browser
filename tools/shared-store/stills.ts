/**
 * One picture for items that move. The exporter catches glint, rotation and
 * moving textures at a random moment, so the same item looks a little different
 * in every version. The versions of a line serve as the moments to choose from.
 */
import { createHash } from 'node:crypto';
import type { MovingItem } from '../../src/lib/dataset/store/storeFormat';
import { iconCells, type IconPixels, type PublishedDataset } from './published';

/** An item whose picture changed at least this often is moving, not only redrawn. */
const MOVING_CHANGES = 2;
/** Average color difference (of 255) that is never seen as a redraw. */
const SAME_LOOK = 4;
/** Captures this many times further apart than usual for the item are different drawings. */
const REDRAWN = 2;
/** The first picture stays unless it shows less than this share of the best one. */
const CLEARLY_LESS = 0.6;

/** Share of visible pixels. */
export function visibleArea(icon: Uint32Array): number {
  let visible = 0;
  for (const pixel of icon) if (pixel >>> 24 > 16) visible++;
  return visible / icon.length;
}

/** The first picture that is not clearly worse than the best. */
export function chooseMoment(areas: readonly number[]): number {
  const best = Math.max(...areas);
  if (areas[0]! >= best * CLEARLY_LESS) return 0;
  return areas.indexOf(best);
}

/** Average difference of the visible pixels, 0 to 255. */
export function pictureDistance(left: Uint32Array, right: Uint32Array): number {
  let sum = 0;
  let visible = 0;
  for (let index = 0; index < left.length; index++) {
    const a = left[index]!;
    const b = right[index]!;
    if ((a | b) >>> 24) visible++;
    if (a === b) continue;
    sum += Math.max(
      Math.abs((a & 255) - (b & 255)),
      Math.abs(((a >>> 8) & 255) - ((b >>> 8) & 255)),
      Math.abs(((a >>> 16) & 255) - ((b >>> 16) & 255)),
      Math.abs((a >>> 24) - (b >>> 24)),
    );
  }
  return visible ? sum / visible : 0;
}

/**
 * Groups captures of one drawing. Captures of a moving item all differ about
 * equally. A redrawn item has groups that are much further apart than that.
 */
export function groupDrawings(pictures: readonly Uint32Array[]): {
  groups: number[];
  limit: number;
} {
  const distances = pictures.map((left) => pictures.map((right) => pictureDistance(left, right)));
  const nearest = distances
    .map((row, index) => Math.min(...row.filter((_, other) => other !== index)))
    .sort((left, right) => left - right);
  const limit = Math.max(SAME_LOOK, nearest[Math.floor((nearest.length - 1) / 2)]! * REDRAWN);
  const groups = pictures.map((_, index) => index);
  distances.forEach((row, left) =>
    row.forEach((distance, right) => {
      if (distance > limit || groups[left] === groups[right]) return;
      const [kept, merged] = [groups[left]!, groups[right]!];
      groups.forEach((group, index) => {
        if (group === merged) groups[index] = kept;
      });
    }),
  );
  return { groups, limit };
}

/** What an item with these captures shows, by position. The first capture is the preferred one. */
export function chooseCaptures(pictures: readonly Uint32Array[]): {
  chosen: number[];
  limit: number;
} {
  const { groups, limit } = groupDrawings(pictures);
  const areas = pictures.map(visibleArea);
  const chosen = groups.map((group) => {
    const members = groups.flatMap((other, index) => (other === group ? [index] : []));
    return members[chooseMoment(members.map((index) => areas[index]!))]!;
  });
  return { chosen, limit };
}

/** Whether pictures in the order of the versions belong to an item that moves. */
export function isMoving(pictures: readonly unknown[]): boolean {
  return (
    pictures.filter((picture, index) => index && picture !== pictures[index - 1]).length >=
    MOVING_CHANGES
  );
}

export const pixelHash = (icon: IconPixels) => createHash('sha256').update(icon).digest('base64');

export interface LineStills {
  moving: MovingItem[];
  /** For each dataset, the `sheet:cell` that a moving item shows instead of its own. */
  cells: Array<Map<string, string>>;
}

/** Items whose captures are compared at a time, which limits the memory needed. */
const COMPARED = 5000;

/** Finds the moving items of a new line and picks one capture for each of their drawings. */
export async function chooseStills(datasets: readonly PublishedDataset[]): Promise<LineStills> {
  const captures = new Map<string, Array<{ dataset: number; cell: string }>>();
  for (const [dataset, source] of datasets.entries()) {
    const cellOf = iconCells(source);
    for (const { id, icon } of await source.goods()) {
      if (!icon) continue;
      const entry = { dataset, cell: cellOf(icon) };
      const known = captures.get(id);
      if (known) known.push(entry);
      else captures.set(id, [entry]);
    }
  }
  const sheets = new Map(
    datasets.flatMap((source) =>
      source.manifest.iconSheets.map((sheet) => [sheet.sha256, { source, sheet }] as const),
    ),
  );
  const readCells = async (
    wanted: ReadonlySet<string>,
    use: (cell: string, icon: IconPixels) => void,
  ) => {
    const bySheet = Map.groupBy(wanted, (cell) => cell.slice(0, 64));
    for (const [hash, cells] of bySheet) {
      const { source, sheet } = sheets.get(hash)!;
      const icons = await source.sheet(sheet);
      for (const cell of cells) use(cell, icons[Number(cell.slice(65))]!);
    }
  };
  const several = [...captures].filter(([, seen]) => isMoving(seen.map(({ cell }) => cell)));
  const hashes = new Map<string, string>();
  await readCells(
    new Set(several.flatMap(([, seen]) => seen.map(({ cell }) => cell))),
    (cell, icon) => hashes.set(cell, pixelHash(icon)),
  );
  const moving = several.filter(([, seen]) => isMoving(seen.map(({ cell }) => hashes.get(cell))));

  const result: LineStills = { moving: [], cells: datasets.map(() => new Map()) };
  for (let start = 0; start < moving.length; start += COMPARED) {
    const compared = moving.slice(start, start + COMPARED);
    const pictures = new Map<string, IconPixels>();
    await readCells(
      new Set(compared.flatMap(([, seen]) => seen.map(({ cell }) => cell))),
      (cell, icon) => pictures.set(cell, icon),
    );
    for (const [id, seen] of compared) {
      const { chosen, limit } = chooseCaptures(seen.map(({ cell }) => pictures.get(cell)!));
      result.moving.push({ id, limit: Math.ceil(limit) });
      seen.forEach(({ dataset, cell }, index) => {
        const still = seen[chosen[index]!]!.cell;
        if (hashes.get(still) !== hashes.get(cell)) result.cells[dataset]!.set(id, still);
      });
    }
  }
  return result;
}
