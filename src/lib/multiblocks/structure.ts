import {
  decodeRuns,
  SIDES,
  type BlockGroup,
  type MultiblockGrid,
  type MultiblockKind,
  type MultiblockLayer,
  type MultiblockLibrary,
  type MultiblockModel,
  type MultiblockStructure,
} from './format';

/** Value of each slider, in the order of the controls. 0 stands for "Not set". */
export type Settings = readonly number[];

export interface Component {
  goods: string;
  name: string;
  amount: number;
  group: BlockGroup;
}

export interface Bounds {
  min: [number, number, number];
  max: [number, number, number];
}

/**
 * Lists of faces for the renderer, two 32-bit numbers each: the position with 10
 * bits per axis, then the library's shape, the sprite and whether it is faded.
 */
export interface Faces {
  opaque: Uint32Array;
  translucent: Uint32Array;
  /** The sprites among them that move. */
  moving: ReadonlySet<number>;
}

interface Face {
  side: number;
  sprite: number;
  translucent: boolean;
  moves: boolean;
  code: number;
}

interface Entry {
  kind: MultiblockKind;
  model: MultiblockModel;
  faces: Face[];
}

/** Bits for each axis of a position. */
export const PLACE_BITS = 10;
const PLACE_MASK = (1 << PLACE_BITS) - 1;
export const packPlace = (x: number, y: number, z: number): number =>
  x | (y << PLACE_BITS) | (z << (2 * PLACE_BITS));
/** Low bits of a face that hold its shape. The sprite follows. */
export const SHAPE_BITS = 14;
/** Marks a face of a block the filter does not match. */
export const FADED = 0x80000000;

/**
 * The same faces from the farthest block to the nearest, for an eye in the given block.
 * Whatever covers a block is no farther along any axis, so counting steps between blocks
 * is enough. Their number is small, which allows sorting without comparing.
 */
export function farthestFirst(faces: Uint32Array, eye: readonly number[]): Uint32Array {
  const count = faces.length / 2;
  const [eyeX, eyeY, eyeZ] = eye.map(Math.floor) as [number, number, number];
  const steps = new Uint32Array(count);
  let nearest = Infinity;
  let farthest = 0;
  for (let index = 0; index < count; index++) {
    const place = faces[index * 2]!;
    const distance =
      Math.abs((place & PLACE_MASK) - eyeX) +
      Math.abs(((place >> PLACE_BITS) & PLACE_MASK) - eyeY) +
      Math.abs((place >>> (2 * PLACE_BITS)) - eyeZ);
    steps[index] = distance;
    if (distance < nearest) nearest = distance;
    if (distance > farthest) farthest = distance;
  }
  const sorted = new Uint32Array(faces.length);
  if (!count) return sorted;
  /** Where the next face with each number of steps goes. */
  const next = new Uint32Array(farthest - nearest + 2);
  for (const distance of steps) next[farthest - distance + 1]!++;
  for (let index = 1; index < next.length; index++) next[index]! += next[index - 1]!;
  for (let index = 0; index < count; index++) {
    const at = next[farthest - steps[index]!]!++;
    sorted[at * 2] = faces[index * 2]!;
    sorted[at * 2 + 1] = faces[index * 2 + 1]!;
  }
  return sorted;
}

const GROUPS: readonly BlockGroup[] = ['controller', 'block', 'hatch'];

class Numbers {
  private values = new Uint32Array(1 << 12);
  length = 0;

  push(first: number, second: number): void {
    if (this.length + 2 > this.values.length) {
      const larger = new Uint32Array(this.values.length * 2);
      larger.set(this.values);
      this.values = larger;
    }
    this.values[this.length++] = first;
    this.values[this.length++] = second;
  }

  finish(): Uint32Array {
    return this.values.slice(0, this.length);
  }
}

/** A grid whose sliders are applied one after another. */
export class LayeredGrid {
  private readonly base: Uint32Array;
  /** Layers by control. The first that fits decides. */
  private readonly controls: UnpackedLayer[][] = [];

  constructor({ base, layers }: MultiblockGrid) {
    this.base = decodeRuns(base);
    for (const layer of layers) {
      let next = 0;
      const roles = layer.skips.map((skip) => (next += skip + 1) - 1);
      (this.controls[layer.control] ??= []).push({ layer, roles, values: [] });
    }
  }

  /**
   * A set channel decides about its blocks alone. A channel that is not set
   * follows the tier, as in the game.
   */
  at(settings: Settings): Uint32Array {
    const numbers = this.base.slice();
    for (const [control, value] of settings.entries()) {
      const chosen = this.controls[control]?.find(({ layer: { when } }) =>
        when.every(([other, expected]) => (settings[other] ?? 0) === expected),
      );
      const runs = chosen?.layer.values[value - chosen.layer.from];
      if (!chosen || !runs) continue;
      const values = (chosen.values[value] ??= decodeRuns(runs));
      for (const [index, role] of chosen.roles.entries()) numbers[role] = values[index]!;
    }
    return numbers;
  }
}

interface UnpackedLayer {
  layer: MultiblockLayer;
  roles: number[];
  values: Array<Uint32Array | undefined>;
}

/** One multiblock: its blocks at any setting, what is visible and what is under the pointer. */
export class Structure {
  /** With all levels that any setting has. */
  readonly size: readonly [x: number, y: number, z: number];
  /** Library numbers of the textures it can show. Faces name them by position. */
  readonly sprites: number[] = [];
  private readonly spriteNumbers = new Map<number, number>();
  private readonly roles: Uint32Array;
  private readonly blocks: LayeredGrid;
  private readonly looks: LayeredGrid;
  private readonly elements: LayeredGrid;
  /** Kind and look of each entry in the cells, from 1, in the order they were first needed. */
  private readonly entries: Array<Entry | undefined> = [undefined];
  private readonly entryNumbers = new Map<number, number>();

  constructor(
    readonly data: MultiblockStructure,
    readonly library: MultiblockLibrary,
  ) {
    const [width, height, depth] = data.size;
    this.size = [width, data.repeats?.height ?? height, depth];
    this.roles = decodeRuns(data.roles);
    if (this.roles.length !== width * height * depth)
      throw new Error('The multiblock data is incomplete');
    this.blocks = new LayeredGrid(data.blocks);
    this.looks = new LayeredGrid(data.looks);
    this.elements = new LayeredGrid(data.accepts);
    for (const kind of data.kinds) {
      const { models, sprites } = library.kinds[kind]!;
      const set = library.modelSets[models]!;
      for (const look of data.models)
        for (const texture of set[look]?.textures ?? []) this.sprite(sprites[texture]!);
    }
  }

  private sprite(number: number): number {
    let position = this.spriteNumbers.get(number);
    if (position === undefined) {
      position = this.sprites.push(number) - 1;
      this.spriteNumbers.set(number, position);
    }
    return position;
  }

  private entry(kindNumber: number, look: number): number {
    const key = kindNumber * 0x10000 + look;
    let entry = this.entryNumbers.get(key);
    if (entry === undefined) {
      const kind = this.library.kinds[this.data.kinds[kindNumber - 1]!]!;
      const models = this.library.modelSets[kind.models]!;
      // A setting that was not recorded can ask for a look that the block never had.
      const model = models[this.data.models[look]!] ?? models[0]!;
      const { shapes, textures } = model;
      const faces = shapes.map((shape, index): Face => {
        const number = kind.sprites[textures[index]!]!;
        const sprite = this.sprite(number);
        const { translucent, animation } = this.library.sprites[number]!;
        const { side, colors } = this.library.shapes[shape]!;
        return {
          side,
          sprite,
          translucent: translucent || colors.some((color) => color >>> 24 < 0xff),
          moves: animation !== undefined,
          code: shape | (sprite << SHAPE_BITS),
        };
      });
      entry = this.entries.push({ kind, model, faces }) - 1;
      this.entryNumbers.set(key, entry);
    }
    return entry;
  }

  /** Settings the tab opens with. Tier 1, and every channel not set. */
  defaults(): number[] {
    return this.data.controls.map(({ key }) => (key === 'tier' ? 1 : 0));
  }

  /** What is at every position, for `kind`. 0 is air. */
  cells(settings: Settings): Uint16Array {
    const recorded = this.recorded(settings);
    const kinds = this.blocks.at(recorded);
    const looks = this.looks.at(recorded);
    const entries = kinds.map((kind, role) => (kind ? this.entry(kind, looks[role]!) : 0));
    return this.places(settings, entries);
  }

  /** The settings that the grids have for these ones. */
  private recorded(settings: Settings): Settings {
    const { repeats } = this.data;
    return repeats
      ? settings.map((value, control) =>
          control === repeats.control ? Math.min(value, repeats.after) : value,
        )
      : settings;
  }

  /** The number of the role at every position, with the levels that repeat. */
  private places(settings: Settings, numbers: Uint32Array): Uint16Array {
    const [width, height, depth] = this.size;
    const layer = width * depth;
    const places = new Uint16Array(layer * height);
    const { repeats } = this.data;
    const added = repeats ? Math.max(0, (settings[repeats.control] ?? 0) - repeats.after) : 0;
    const split = repeats ? (repeats.level + 1) * layer : 0;
    for (const [index, role] of this.roles.entries()) {
      const number = numbers[role]!;
      // Levels above the last one are left out, because an array ignores what is behind its end.
      if (number) places[index < split ? index : index + added * layer] = number;
    }
    for (let copy = 0; copy < added; copy++)
      places.copyWithin(split + copy * layer, split - layer, split);
    // Where the top is left out, nothing covers the last level.
    if (repeats && repeats.last + added >= height)
      for (let index = 0; index < layer; index++)
        places[(height - 1) * layer + index] = numbers[this.roles[repeats.last * layer + index]!]!;
    return places;
  }

  /** What every position accepts, for `element`. */
  accepts(settings: Settings): Uint16Array {
    return this.places(settings, this.elements.at(this.recorded(settings)));
  }

  /** Index into the cells. */
  at(x: number, y: number, z: number): number {
    const [width, , depth] = this.size;
    return (y * depth + z) * width + x;
  }

  position(index: number): [x: number, y: number, z: number] {
    const [width, , depth] = this.size;
    const layer = width * depth;
    return [index % width, Math.floor(index / layer), Math.floor((index % layer) / width)];
  }

  kind(entry: number): MultiblockKind {
    return this.entries[entry]!.kind;
  }

  model(entry: number): MultiblockModel {
    return this.entries[entry]!.model;
  }

  /** The hint dot of a position and the slots of items that fit there. */
  element(number: number): { dot: number; slots: string[][] } | undefined {
    const element = this.library.elements[this.data.elements[number - 1]!];
    return (
      element && { dot: element.dot, slots: element.slots.map((slot) => this.library.slots[slot]!) }
    );
  }

  hint(dot: number): string | undefined {
    return this.data.hints.find((hint) => hint.dot === dot)?.text;
  }

  get hasHatches(): boolean {
    return this.data.elements.some((element) => this.library.elements[element]!.dot > 0);
  }

  /** The corner blocks of what is built. Empty structures have none. */
  bounds(cells: Uint16Array): Bounds | undefined {
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let index = 0; index < cells.length; index++) {
      if (!cells[index]) continue;
      const position = this.position(index);
      for (let axis = 0; axis < 3; axis++) {
        if (position[axis]! < min[axis]!) min[axis] = position[axis]!;
        if (position[axis]! > max[axis]!) max[axis] = position[axis]!;
      }
    }
    return min[0] === Infinity ? undefined : { min, max };
  }

  /** First and last index of one level, or of everything. */
  private range(level?: number): [from: number, to: number] {
    const [width, height, depth] = this.size;
    const layer = width * depth;
    if (level === undefined) return [0, layer * height];
    return [level * layer, (level + 1) * layer];
  }

  /** The component list in the game's order: controllers, blocks, hatches, most first. */
  components(cells: Uint16Array, level?: number): Component[] {
    const counts = new Uint32Array(this.entries.length);
    const [from, to] = this.range(level);
    for (let index = from; index < to; index++) counts[cells[index]!]!++;
    const byItem = new Map<string, Component>();
    for (let entry = 1; entry < counts.length; entry++) {
      if (!counts[entry]) continue;
      const { item, group, amount, name } = this.kind(entry);
      if (item === null) continue;
      const key = `${group}:${item}`;
      const component = byItem.get(key) ?? { goods: item, name, amount: 0, group };
      component.amount += counts[entry]! * amount;
      byItem.set(key, component);
    }
    return [...byItem.values()].sort(
      (left, right) =>
        GROUPS.indexOf(left.group) - GROUPS.indexOf(right.group) ||
        right.amount - left.amount ||
        (left.name < right.name ? 1 : -1),
    );
  }

  /**
   * The faces worth drawing. Faces between two blocks are left out, except in a
   * single level, which the game draws as if nothing were around it.
   */
  faces(cells: Uint16Array, level?: number, faded?: (kind: MultiblockKind) => boolean): Faces {
    const [width, height, depth] = this.size;
    const steps = SIDES.map(([x, y, z]) => (y * depth + z) * width + x);
    const fades = this.entries.map((entry) => (entry && faded?.(entry.kind)) ?? false);
    const solid = new Numbers();
    const clear = new Numbers();
    const moving = new Set<number>();
    const [from, to] = this.range(level);
    for (let index = from; index < to; index++) {
      const entry = cells[index]!;
      if (!entry) continue;
      const [x, y, z] = this.position(index);
      const { kind, faces } = this.entries[entry]!;
      let hidden = 0;
      if (level === undefined && !fades[entry])
        for (let side = 0; side < 6; side++) {
          const [dx, dy, dz] = SIDES[side]!;
          if (x + dx < 0 || y + dy < 0 || z + dz < 0) continue;
          if (x + dx >= width || y + dy >= height || z + dz >= depth) continue;
          const neighbor = cells[index + steps[side]!]!;
          if (!neighbor || fades[neighbor]) continue;
          const other = this.entries[neighbor]!.kind;
          if (other.opaque || (kind.joins && other === kind)) hidden |= 1 << side;
        }
      if (hidden === 63 && kind.opaque) continue;
      const place = packPlace(x, y, z);
      for (const { side, sprite, translucent, moves, code } of faces) {
        if (hidden & (1 << side)) continue;
        if (moves) moving.add(sprite);
        if (fades[entry]) clear.push(place, (code | FADED) >>> 0);
        else (translucent ? clear : solid).push(place, code);
      }
    }
    return { opaque: solid.finish(), translucent: clear.finish(), moving };
  }

  /** Sides of the visible hatch positions, with the hint dot that colors them. */
  hatchFaces(accepts: Uint16Array, level?: number): Uint32Array {
    const { size } = this;
    const dots = Uint8Array.from([
      0,
      ...this.data.elements.map((element) => this.library.elements[element]!.dot),
    ]);
    const faces = new Numbers();
    const [from, to] = this.range(level);
    for (let index = from; index < to; index++) {
      const dot = dots[accepts[index]!]!;
      if (!dot) continue;
      const [x, y, z] = this.position(index);
      for (let side = 0; side < 6; side++) {
        const [dx, dy, dz] = SIDES[side]!;
        const [nx, ny, nz] = [x + dx, y + dy, z + dz];
        const inside =
          nx >= 0 && ny >= 0 && nz >= 0 && nx < size[0] && ny < size[1] && nz < size[2];
        if (inside && (level === undefined || ny === level)) {
          if (dots[accepts[this.at(nx, ny, nz)]!] === dot) continue;
        }
        faces.push(packPlace(x, y, z), side | (dot << 3));
      }
    }
    return faces.finish();
  }

  /** The first block a ray from `origin` meets, walking from block to block. */
  pick(
    cells: Uint16Array,
    origin: readonly [number, number, number],
    direction: readonly [number, number, number],
    level?: number,
  ): number | undefined {
    const { size } = this;
    const low = [0, level ?? 0, 0];
    const high = [size[0], level === undefined ? size[1] : level + 1, size[2]];
    let enter = 0;
    let leave = Infinity;
    for (let axis = 0; axis < 3; axis++) {
      const step = direction[axis]!;
      const start = origin[axis]!;
      if (step === 0) {
        if (start < low[axis]! || start > high[axis]!) return undefined;
        continue;
      }
      const a = (low[axis]! - start) / step;
      const b = (high[axis]! - start) / step;
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
    }
    if (enter > leave) return undefined;
    const cell = [0, 0, 0];
    const next = [Infinity, Infinity, Infinity];
    const cross = [Infinity, Infinity, Infinity];
    const step = [0, 0, 0];
    for (let axis = 0; axis < 3; axis++) {
      const at = origin[axis]! + direction[axis]! * (enter + 1e-6);
      cell[axis] = Math.min(high[axis]! - 1, Math.max(low[axis]!, Math.floor(at)));
      if (direction[axis] === 0) continue;
      step[axis] = Math.sign(direction[axis]!);
      cross[axis] = Math.abs(1 / direction[axis]!);
      const edge = cell[axis]! + (step[axis]! > 0 ? 1 : 0);
      next[axis] = (edge - origin[axis]!) / direction[axis]!;
    }
    while (true) {
      const index = this.at(cell[0]!, cell[1]!, cell[2]!);
      if (cells[index]) return index;
      const axis =
        next[0]! < next[1]! ? (next[0]! < next[2]! ? 0 : 2) : next[1]! < next[2]! ? 1 : 2;
      cell[axis]! += step[axis]!;
      if (cell[axis]! < low[axis]! || cell[axis]! >= high[axis]!) return undefined;
      next[axis]! += cross[axis]!;
    }
  }
}
