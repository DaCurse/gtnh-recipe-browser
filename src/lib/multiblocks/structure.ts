import {
  decodeRuns,
  QUAD_VALUES,
  SIDES,
  type BlockGroup,
  type MultiblockData,
  type MultiblockGrid,
  type MultiblockLayer,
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

/** Lists of quads for the renderer: two 32-bit numbers each. */
export interface Faces {
  opaque: Uint32Array;
  translucent: Uint32Array;
}

const GROUPS: readonly BlockGroup[] = ['controller', 'block', 'hatch'];
/** Side number of quads that no neighbor hides. */
export const NO_SIDE = 6;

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
class LayeredGrid {
  private readonly base: Uint16Array;
  /** Layers by control, those for a value of another control first. */
  private readonly controls: UnpackedLayer[][] = [];

  constructor(
    { runs, layers }: MultiblockGrid,
    private readonly volume: number,
  ) {
    this.base = decodeRuns(runs, volume);
    const order = ({ when }: MultiblockLayer) => (when ? when[0] : -1);
    for (const layer of layers.toSorted((left, right) => order(right) - order(left)))
      (this.controls[layer.control] ??= []).push({ layer, values: [] });
  }

  /**
   * A set channel decides about its blocks alone. A channel that is not set
   * follows the tier, as in the game.
   */
  at(settings: Settings): Uint16Array {
    const cells = this.base.slice();
    for (const [control, value] of settings.entries()) {
      const chosen = this.controls[control]?.find(
        ({ layer: { when } }) => !when || (settings[when[0]] ?? 0) === when[1],
      );
      const runs = chosen?.layer.values[value - chosen.layer.from];
      if (!chosen || !runs) continue;
      chosen.positions ??= setPositions(decodeRuns(chosen.layer.positions, this.volume));
      const entries = (chosen.values[value] ??= decodeRuns(runs, chosen.positions.length));
      for (let index = 0; index < entries.length; index++)
        cells[chosen.positions[index]!] = entries[index]!;
    }
    return cells;
  }
}

interface UnpackedLayer {
  layer: MultiblockLayer;
  positions?: Uint32Array;
  values: Array<Uint16Array | undefined>;
}

function setPositions(flags: Uint16Array): Uint32Array {
  const positions: number[] = [];
  for (let at = 0; at < flags.length; at++) if (flags[at]) positions.push(at);
  return Uint32Array.from(positions);
}

/** One multiblock: its blocks at any setting, what is visible and what is under the pointer. */
export class Structure {
  readonly volume: number;
  private readonly blocks: LayeredGrid;
  private readonly elements: LayeredGrid;
  private readonly quadSprite: Uint16Array;
  private readonly quadSide: Uint8Array;

  constructor(readonly data: MultiblockData) {
    const [width, height, depth] = data.size;
    this.volume = width * height * depth;
    this.blocks = new LayeredGrid(data.cells, this.volume);
    this.elements = new LayeredGrid(data.accepts, this.volume);
    const quads = this.quads();
    const count = quads.length / QUAD_VALUES;
    this.quadSprite = new Uint16Array(count);
    this.quadSide = new Uint8Array(count);
    for (let quad = 0; quad < count; quad++) {
      this.quadSprite[quad] = quads[quad * QUAD_VALUES]!;
      this.quadSide[quad] = quads[quad * QUAD_VALUES + 1]!;
    }
  }

  quads(): Int16Array {
    const { quads } = this.data;
    return new Int16Array(new Uint8Array(quads).buffer);
  }

  /** Settings the tab opens with. Tier 1, and every channel not set. */
  defaults(): number[] {
    return this.data.controls.map(({ key }) => (key === 'tier' ? 1 : 0));
  }

  /** Palette entry at every position, 0 for air. */
  cells(settings: Settings): Uint16Array {
    return this.blocks.at(settings);
  }

  /** What every position accepts, for `element`. */
  accepts(settings: Settings): Uint16Array {
    return this.elements.at(settings);
  }

  /** Index into the cells. */
  at(x: number, y: number, z: number): number {
    const [width, , depth] = this.data.size;
    return (y * depth + z) * width + x;
  }

  position(index: number): [x: number, y: number, z: number] {
    const [width, , depth] = this.data.size;
    const layer = width * depth;
    return [index % width, Math.floor(index / layer), Math.floor((index % layer) / width)];
  }

  block(entry: number) {
    return this.data.blocks[this.data.palette[(entry - 1) * 2]!]!;
  }

  element(number: number) {
    return this.data.elements[number - 1];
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
    if (level === undefined) return [0, this.volume];
    const layer = this.data.size[0] * this.data.size[2];
    return [level * layer, (level + 1) * layer];
  }

  /** The component list in the game's order: controllers, blocks, hatches, most first. */
  components(cells: Uint16Array, level?: number): Component[] {
    const counts = new Uint32Array(this.data.palette.length / 2 + 1);
    const [from, to] = this.range(level);
    for (let index = from; index < to; index++) counts[cells[index]!]!++;
    const byItem = new Map<string, Component>();
    for (let entry = 1; entry < counts.length; entry++) {
      if (!counts[entry]) continue;
      const { goods, group, amount, name } = this.block(entry);
      if (goods < 0) continue;
      const id = this.data.goods[goods]!;
      const key = `${group}:${id}`;
      const component = byItem.get(key) ?? { goods: id, name, amount: 0, group };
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
   * The quads worth drawing. Faces between two blocks are left out, except in a
   * single level, which the game draws as if nothing were around it.
   */
  faces(cells: Uint16Array, level?: number, faded?: (entry: number) => boolean): Faces {
    const { palette, blocks, models, sprites, size } = this.data;
    const [width, height, depth] = size;
    const steps = SIDES.map(([x, y, z]) => (y * depth + z) * width + x);
    const entries = palette.length / 2;
    const block = new Uint16Array(entries + 1);
    const opaque = new Uint8Array(entries + 1);
    const fades = new Uint8Array(entries + 1);
    for (let entry = 1; entry <= entries; entry++) {
      block[entry] = palette[(entry - 1) * 2]!;
      opaque[entry] = Number(blocks[block[entry]!]!.opaque);
      fades[entry] = Number(faded?.(entry) ?? false);
    }
    const solid = new Numbers();
    const clear = new Numbers();
    const [from, to] = this.range(level);
    for (let index = from; index < to; index++) {
      const entry = cells[index]!;
      if (!entry) continue;
      const [x, y, z] = this.position(index);
      const joins = blocks[block[entry]!]!.joins;
      let hidden = 0;
      if (level === undefined && !fades[entry])
        for (let side = 0; side < 6; side++) {
          const [dx, dy, dz] = SIDES[side]!;
          if (x + dx < 0 || y + dy < 0 || z + dz < 0) continue;
          if (x + dx >= width || y + dy >= height || z + dz >= depth) continue;
          const neighbor = cells[index + steps[side]!]!;
          if (!neighbor || fades[neighbor]) continue;
          if (opaque[neighbor] || (joins && block[neighbor] === block[entry])) hidden |= 1 << side;
        }
      if (hidden === 63 && opaque[entry]) continue;
      const place = x | (y << 10) | (z << 20);
      for (const quad of models[palette[(entry - 1) * 2 + 1]!]!) {
        if (hidden & (1 << this.quadSide[quad]!)) continue;
        const list = fades[entry] || sprites[this.quadSprite[quad]!]!.translucent ? clear : solid;
        list.push(place, fades[entry] ? quad | FADED : quad);
      }
    }
    return { opaque: solid.finish(), translucent: clear.finish() };
  }

  /** Sides of the visible hatch positions, with the hint dot that colors them. */
  hatchFaces(accepts: Uint16Array, level?: number): Uint32Array {
    const { size, elements } = this.data;
    const dots = Uint8Array.from([0, ...elements.map(({ dot }) => dot)]);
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
        faces.push(x | (y << 10) | (z << 20), side | (dot << 3));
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
    const { size } = this.data;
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

/** Marks a quad of a block the filter does not match. */
export const FADED = 0x80000000;
