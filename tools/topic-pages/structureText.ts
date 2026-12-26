/** Puts the structure of a multiblock into words: its blocks, sizes, tiers and hatches. */
import type { Component, Structure } from '../../src/lib/multiblocks/structure';

/** More values than this are cut short. */
const MOST_VALUES = 16;

interface Variation {
  /** `Tier`, `Height` or the name of another channel. */
  name: string;
  /** Steps that all add the same are told at once. */
  steady?: { first: number; last: number; added: Component[] };
  /** What differs from the smallest build. Values in a row that are the same are told at once. */
  values: Array<{ first: number; last: number; changed: Component[] }>;
  /** Values that are left out. */
  left: number;
}

export interface HatchPlace {
  where: string;
  positions: number;
  fits: string;
}

const capitalize = (text: string) => text[0]!.toUpperCase() + text.slice(1).replaceAll('_', ' ');
const isBlock = ({ group }: Component) => group !== 'hatch';
const total = (blocks: readonly Component[]) =>
  blocks.reduce((count, { amount }) => count + amount, 0);

const blockList = (components: readonly Component[]) =>
  components.map(({ goods, amount }) => `${goods} ${amount}`).join();

/** The components of one build that another one doesn't have in the same number. */
function difference(from: readonly Component[], to: readonly Component[]): Component[] {
  const before = new Map(from.map(({ goods, amount }) => [goods, amount]));
  return to.filter(({ goods, amount }) => before.get(goods) !== amount);
}

function steadyStep(builds: Component[][]): Component[] | undefined {
  const steps = builds.slice(1).map((build, index) => {
    const before = new Map(builds[index]!.map(({ goods, amount }) => [goods, amount]));
    return difference(builds[index]!, build).map((component) => ({
      ...component,
      amount: component.amount - (before.get(component.goods) ?? 0),
    }));
  });
  const [first] = steps;
  return first?.length &&
    first.every(({ amount }) => amount > 0) &&
    steps.every((step) => blockList(step) === blockList(first))
    ? first
    : undefined;
}

export function describeStructure(structure: Structure) {
  const settings = structure.defaults();
  const cells = structure.cells(settings);
  const components = structure.components(cells);
  const blocks = components.filter(isBlock);
  const { min, max } = structure.bounds(cells)!;

  const variations: Variation[] = [];
  const seen = new Set<string>();
  for (const [control, { key, min: first, max: last }] of structure.data.controls.entries()) {
    const values = Array.from({ length: last - Math.max(first, 1) + 1 }, (_, index) => ({
      value: Math.max(first, 1) + index,
    }));
    const builds = values.map(({ value }) =>
      structure.components(structure.cells(settings.with(control, value))).filter(isBlock),
    );
    const added = builds.length > 2 ? steadyStep(builds) : undefined;
    if (added) {
      variations.push({
        name: capitalize(key),
        steady: { first: values[0]!.value, last, added },
        values: [],
        left: 0,
      });
      continue;
    }
    const changes = values
      .map(({ value }, index) => ({ value, changed: difference(blocks, builds[index]!) }))
      .filter(({ changed }) => changed.length);
    // A channel usually repeats what the tier does.
    const isNew = changes.some(({ changed }) => !seen.has(blockList(changed)));
    for (const { changed } of changes) seen.add(blockList(changed));
    const merged: Variation['values'] = [];
    for (const { value, changed } of changes) {
      const before = merged.at(-1);
      if (before?.last === value - 1 && blockList(before.changed) === blockList(changed))
        before.last = value;
      else merged.push({ first: value, last: value, changed });
    }
    if (isNew)
      variations.push({
        name: capitalize(key),
        values: merged.slice(0, MOST_VALUES),
        left: Math.max(0, merged.length - MOST_VALUES),
      });
  }

  const places = new Map<number, Set<number>>();
  const amounts = new Map<number, number>();
  for (const [index, number] of structure.accepts(settings).entries()) {
    const dot = structure.element(number)?.dot;
    if (!dot) continue;
    places.set(dot, (places.get(dot) ?? new Set()).add(structure.position(index)[1] - min[1]));
    amounts.set(dot, (amounts.get(dot) ?? 0) + 1);
  }
  const height = max[1] - min[1] + 1;
  const layerNames = (levels: ReadonlySet<number>) => {
    const sorted = [...levels].sort((left, right) => left - right);
    if (height === 1) return 'Anywhere';
    if (sorted.length === height) return 'Any layer';
    if (sorted.length === 1 && sorted[0] === 0) return 'Bottom layer';
    if (sorted.length === 1 && sorted[0] === height - 1) return 'Top layer';
    const ranges: string[] = [];
    for (let start = 0; start < sorted.length;) {
      let end = start;
      while (sorted[end + 1] === sorted[end]! + 1) end++;
      ranges.push(
        start === end ? `${sorted[start]! + 1}` : `${sorted[start]! + 1}–${sorted[end]! + 1}`,
      );
      start = end + 1;
    }
    return `${sorted.length > 1 ? 'Layers' : 'Layer'} ${ranges.join(', ')} from the bottom`;
  };
  const hatches = structure.data.hints
    .filter(({ text }) => !text.startsWith('of id '))
    .map(({ dot, text }): HatchPlace => {
      const levels = places.get(dot);
      return {
        where: levels ? layerNames(levels) : '',
        positions: amounts.get(dot) ?? 0,
        fits: text,
      };
    });

  return {
    blocks,
    placedHatches: components.filter((component) => !isBlock(component)),
    count: total(components),
    size: min.map((value, axis) => max[axis]! - value + 1) as [number, number, number],
    variations,
    hatches,
  };
}
