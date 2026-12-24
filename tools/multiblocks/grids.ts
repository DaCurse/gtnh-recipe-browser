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
    const wrong = options[control]!.map((layers) => {
      const result = new LayeredGrid({ base, layers: chosen.with(control, layers).flat() });
      return combined.reduce((total, { settings, grid }) => {
        const numbers = result.at(settings);
        return total + grid.reduce((sum, value, role) => sum + Number(value !== numbers[role]), 0);
      }, 0);
    });
    chosen[control] = options[control]![wrong.indexOf(Math.min(...wrong))]!;
  }
  return { base, layers: chosen.flat() };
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
