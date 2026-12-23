/**
 * One picture for items that move. The exporter catches glint, rotation and
 * moving textures at a random moment, so the same item looks a little different
 * in every version. The versions of a line serve as the moments to choose from.
 */
import type { StoreReader } from './storeReader';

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
export function groupDrawings(pictures: readonly Uint32Array[]): number[] {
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
  return groups;
}

/** In `version`, the item shows the picture that `from` has of it. */
export interface Still {
  goodsId: string;
  version: string;
  from: string;
}

/**
 * Finds moving items and picks one capture for each of their drawings. The
 * readers are those of an exact store, oldest version first.
 */
export async function chooseStills(readers: readonly StoreReader[]): Promise<Still[]> {
  const newest = readers.at(-1)!;
  const seenBy = new Map<string, Array<{ version: string; icon: number }>>();
  for (const reader of readers)
    for (const { id, icon } of (await reader.start()).goods) {
      if (typeof icon !== 'number') continue;
      const entry = { version: reader.version.version, icon };
      const known = seenBy.get(id);
      if (known) known.push(entry);
      else seenBy.set(id, [entry]);
    }
  const moving = [...seenBy].filter(
    ([, seen]) =>
      seen.filter(({ icon }, index) => index && icon !== seen[index - 1]!.icon).length >=
      MOVING_CHANGES,
  );
  const needed = new Set(moving.flatMap(([, seen]) => seen.map(({ icon }) => icon)));
  const pictures = new Map<number, Uint32Array>();
  for (const [line, { first, count }] of newest.version.icons.entries())
    for (let start = 0, pack = 0; start < count; pack++)
      for (const icon of await newest.readIconPack(line, pack)) {
        const number = first + start++;
        if (needed.has(number)) pictures.set(number, icon.slice());
      }
  const stills: Still[] = [];
  for (const [goodsId, seen] of moving) {
    const icons = seen.map(({ icon }) => pictures.get(icon)!);
    const groups = groupDrawings(icons);
    for (const group of new Set(groups)) {
      const members = seen.map((_, index) => index).filter((index) => groups[index] === group);
      const moment = members[chooseMoment(members.map((index) => visibleArea(icons[index]!)))]!;
      for (const index of members)
        if (seen[index]!.icon !== seen[moment]!.icon)
          stills.push({ goodsId, version: seen[index]!.version, from: seen[moment]!.version });
    }
  }
  return stills;
}
