/** What sliders do to a multiblock, as few numbers as possible. */
import {
  encodeRuns,
  type MultiblockGrid,
  type MultiblockLayer,
  type Runs,
} from '../../src/lib/multiblocks/format';
import { LayeredGrid } from '../../src/lib/multiblocks/structure';

interface GridState {
  settings: number[];
  grid: Uint16Array;
}

/** Positions that hold equal numbers in every grid share a role. */
export function findRoles(
  volume: number,
  grids: Iterable<Uint16Array>,
): { roles: Runs; pick: (grid: Uint16Array) => Uint16Array } {
  const roles = new Uint32Array(volume);
  let count = 1;
  for (const grid of grids) {
    const numbers = new Map<number, number>();
    for (let position = 0; position < volume; position++) {
      const key = roles[position]! * 0x10000 + grid[position]!;
      let role = numbers.get(key);
      if (role === undefined) numbers.set(key, (role = numbers.size));
      roles[position] = role;
    }
    count = numbers.size;
  }
  const first = new Int32Array(count).fill(-1);
  for (const [position, role] of roles.entries()) if (first[role] === -1) first[role] = position;
  return {
    roles: encodeRuns(roles),
    pick: (grid) => Uint16Array.from(first, (position) => grid[position]!),
  };
}

/**
 * The first state is the base. Every slider gets the roles it changes, and
 * its own list of them for each value of another slider that moves its blocks.
 * Where several others do, the recorded combinations tell which one decides.
 */
export function packGrid(states: readonly GridState[]): MultiblockGrid {
  const { settings: first, grid } = states[0]!;
  const found = new Map(states.map(({ settings, grid }) => [settings.join(), grid]));
  const combined = states.filter(
    ({ settings }) => settings.filter((value, control) => value !== first[control]).length > 2,
  );
  const base = encodeRuns(grid);
  const options = [...first.keys()].map((control) => layerOptions(first, found, control));
  const chosen = options.map(([layers]) => layers!);
  const open = options.flatMap((layers, control) => (layers.length > 1 ? [control] : []));
  // One slider after another, and again, because the later ones build on the earlier ones.
  for (const control of combined.length ? [...open, ...open] : []) {
    const wrong = options[control]!.map((layers) =>
      wrongIn(combined, { base, layers: chosen.with(control, layers).flat() }),
    );
    chosen[control] = options[control]![wrong.indexOf(Math.min(...wrong))]!;
  }
  let layers = chosen.flat();
  let wrong = wrongIn(combined, { base, layers });
  for (let control = 2; control < first.length && wrong; control++)
    for (const [shape, other] of pairsBelow(control)) {
      const joint = layersOfThree(first, found, { base, layers }, shape, other, control);
      const result = joint && wrongIn(combined, { base, layers: joint });
      if (result !== undefined && result < wrong) [layers, wrong] = [joint!, result];
    }
  return { base, layers };
}

const pairsBelow = (control: number) =>
  Array.from({ length: control }, (_, other) =>
    Array.from({ length: other }, (_, shape) => [shape, other] as const),
  ).flat();

/** How many numbers of the recorded grids come out wrong. */
function wrongIn(states: readonly GridState[], packed: MultiblockGrid): number {
  const result = new LayeredGrid(packed);
  return states.reduce((total, { settings, grid }) => {
    const numbers = result.at(settings);
    return total + grid.reduce((sum, value, role) => sum + Number(value !== numbers[role]), 0);
  }, 0);
}

/**
 * New layers for the last of three sliders if two of them do something together that depends on the
 * first one too, such as a capacitor that is too strong for the glass, at every height. A few pairs
 * of values are recorded with every value of the first slider. The others follow the one that has
 * the same result while the first slider stays, or else the one that differs in the same way from
 * what both sliders do alone.
 */
function layersOfThree(
  first: number[],
  found: ReadonlyMap<string, Uint16Array>,
  packed: MultiblockGrid,
  shape: number,
  other: number,
  control: number,
): MultiblockLayer[] | undefined {
  const last = (slider: number) => {
    let value = first[slider]!;
    while (found.has(first.with(slider, value + 1).join())) value++;
    return value;
  };
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, index) => from + index);
  const shapes = range(first[shape]! + 1, last(shape));
  const others = range(first[other]!, last(other));
  const values = range(first[control]! + 1, last(control));
  const settings = (at: number, second: number, third: number) =>
    first.with(shape, at).with(other, second).with(control, third);
  // The layers have every pair of values as recorded.
  const pairs = new LayeredGrid(packed);
  const known = new Map<string, Uint16Array>();
  const pair = (at: number, second: number, third: number) => {
    const key = `${at},${second},${third}`;
    let grid = known.get(key);
    if (!grid) known.set(key, (grid = Uint16Array.from(pairs.at(settings(at, second, third)))));
    return grid;
  };
  const changes = new Map<number, Uint8Array>();
  /** What the last slider shows if it does the same whatever the second one is at. */
  const expected = (at: number, second: number, third: number) => {
    let changed = changes.get(at);
    if (!changed) {
      const start = pair(at, others[0]!, first[control]!);
      changed = changedRoles(
        start,
        values.map((value) => pair(at, others[0]!, value)),
      );
      changes.set(at, changed);
    }
    const alone = pair(at, others[0]!, third);
    return pair(at, second, first[control]!).map((value, role) =>
      changed[role] ? alone[role]! : value,
    );
  };
  type Difference = Array<[role: number, value: number]>;
  const difference = (from: Uint16Array, to: Uint16Array): Difference =>
    [...to.entries()].filter(([role, value]) => value !== from[role]);

  /** The recorded rows, by the result and by the difference while the first slider stays. */
  const results = new Map<string, Uint16Array[]>();
  const differences = new Map<string, Difference[]>();
  const start = first[shape]!;
  const resultOf = (second: number, third: number) => pair(start, second, third).join();
  const differenceOf = (second: number, third: number) =>
    difference(expected(start, second, third), pair(start, second, third)).join(' ');
  for (const second of others.slice(1))
    for (const third of values) {
      const row = shapes.map((at) => found.get(settings(at, second, third).join()));
      if (!row.every((grid) => grid !== undefined)) continue;
      results.set(resultOf(second, third), row);
      differences.set(
        differenceOf(second, third),
        row.map((grid, index) => difference(expected(shapes[index]!, second, third), grid)),
      );
    }
  if (!results.size) return undefined;
  /** What a pair shows at every value of the first slider. */
  const rowOf = (second: number, third: number): Uint16Array[] => {
    const result = second === others[0] ? undefined : results.get(resultOf(second, third));
    if (result) return result;
    const known = second === others[0] ? undefined : differences.get(differenceOf(second, third));
    return shapes.map((at, index) => {
      const grid = expected(at, second, third);
      for (const [role, value] of known?.[index] ?? []) grid[role] = value;
      return grid;
    });
  };
  const rows = others.map((second) => values.map((third) => rowOf(second, third)));

  const layers: MultiblockLayer[] = [];
  for (const [index, at] of shapes.entries()) {
    const kinds = new Map<string, { layer: MultiblockLayer; seconds: number[] }>();
    for (const [number, second] of others.entries()) {
      const grids = rows[number]!.map((row) => row[index]!);
      const start = pair(at, second, first[control]!);
      const made = layer(control, values[0]!, [], changedRoles(start, grids), grids);
      const key = JSON.stringify(made);
      const kind = kinds.get(key) ?? { layer: made, seconds: [] };
      kinds.set(key, kind);
      kind.seconds.push(second);
    }
    // The most common one doesn't need the second slider's value.
    const sorted = [...kinds.values()].sort((a, b) => a.seconds.length - b.seconds.length);
    const common = sorted.pop()!;
    for (const { layer, seconds } of sorted)
      for (const second of seconds)
        layers.push({
          ...layer,
          when: [
            [shape, at],
            [other, second],
          ],
        });
    layers.push({ ...common.layer, when: [[shape, at]] });
  }
  const rest = packed.layers.filter(
    (layer) => layer.control !== control || layer.when.every(([slider]) => slider !== shape),
  );
  return [...layers, ...rest];
}

function permutations<T>(values: readonly T[]): T[][] {
  if (values.length < 2) return [[...values]];
  return values.flatMap((value, index) =>
    permutations(values.toSpliced(index, 1)).map((rest) => [value, ...rest]),
  );
}

/** The ways to store what a slider does. The first layer that fits the settings decides. */
function layerOptions(
  first: number[],
  found: ReadonlyMap<string, Uint16Array>,
  control: number,
): MultiblockLayer[][] {
  const from = first[control]! + 1;
  /** The slider's recorded values while everything else stays. */
  const valuesFrom = (settings: number[]): Uint16Array[] => {
    const values: Uint16Array[] = [];
    while (true) {
      const grid = found.get(settings.with(control, from + values.length).join());
      if (!grid) return values;
      values.push(grid);
    }
  };
  const base = found.get(first.join())!;
  const plain = valuesFrom(first);
  const changes = changedRoles(base, plain);
  const alone = changes.includes(1) ? [layer(control, from, [], changes, plain)] : [];
  /** For each other slider that moves the blocks, its values and whether they do. */
  const moving: Array<{ moved: MultiblockLayer[]; all: MultiblockLayer[] }> = [];
  for (let other = 0; other < control; other++) {
    const moved: MultiblockLayer[] = [];
    const all: MultiblockLayer[] = [];
    for (let value = first[other]! + 1; ; value++) {
      const settings = first.with(other, value);
      const start = found.get(settings.join());
      if (!start) break;
      const when: MultiblockLayer['when'] = [[other, value]];
      const values = valuesFrom(settings);
      // Fewer were recorded where both sliders do what they do alone.
      const follows =
        values.length < plain.length ||
        values.every((grid, index) =>
          grid.every((entry, at) => entry === (changes[at] ? plain[index]! : start)[at]),
        );
      if (!follows) moved.push(layer(control, from, when, changedRoles(start, values), values));
      all.push(follows ? layer(control, from, when, changes, plain) : moved.at(-1)!);
    }
    if (moved.length) moving.push({ moved, all });
  }
  if (moving.length < 2) return [[...moving.flatMap(({ moved }) => moved), ...alone]];
  return permutations(moving.toReversed()).flatMap((order) =>
    (['moved', 'all'] as const).map((kind) => [...order.flatMap((entry) => entry[kind]), ...alone]),
  );
}

function changedRoles(base: Uint16Array, values: readonly Uint16Array[]): Uint8Array {
  const changed = new Uint8Array(base.length);
  for (const grid of values)
    for (let at = 0; at < base.length; at++) if (grid[at] !== base[at]) changed[at] = 1;
  return changed;
}

function layer(
  control: number,
  from: number,
  when: MultiblockLayer['when'],
  changed: Uint8Array,
  values: readonly Uint16Array[],
): MultiblockLayer {
  const skips: number[] = [];
  let next = 0;
  for (const [role, change] of changed.entries())
    if (change) {
      skips.push(role - next);
      next = role + 1;
    }
  return {
    control,
    from,
    when,
    skips,
    values: values.map((grid) => encodeRuns(grid.filter((_, role) => changed[role]))),
  };
}
