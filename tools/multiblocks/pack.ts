import {
  encodeRuns,
  SIDES,
  UNIT,
  type MultiblockBlock,
  type MultiblockData,
  type MultiblockGrid,
  type MultiblockLayer,
  type MultiblockSprite,
} from '../../src/lib/multiblocks/format';
import { NO_SIDE, Structure } from '../../src/lib/multiblocks/structure';
import { CELL_VALUES, stateCells, type RawMultiblock } from './raw';

export interface PackReport {
  name: string;
  blocks: number;
  states: number;
  /** Settings whose blocks the packed data gets wrong, with the number of blocks. */
  mismatches: Array<{ set: Record<string, number>; blocks: number }>;
  /** Settings where a position lists other candidates than in the game. */
  candidateDifferences: number;
  /** Faces next to see-through blocks that the game draws differently. */
  faceDifferences: number;
  /** Blocks whose moving parts the game draws on top, or that it draws only in that way. */
  missing: string[];
}

/** Gives every different value a number, in order of appearance. */
class Numbering<T> {
  readonly values: T[] = [];
  private readonly numbers = new Map<string, number>();

  of(value: T, key = String(value)): number {
    let number = this.numbers.get(key);
    if (number === undefined) {
      number = this.values.length;
      this.numbers.set(key, number);
      this.values.push(value);
    }
    return number;
  }
}

/** The side of the block a quad lies on, or NO_SIDE. */
function quadSide(quad: readonly number[]): number {
  for (const [side, normal] of SIDES.entries()) {
    const axis = normal.findIndex((value) => value !== 0);
    const plane = normal[axis]! > 0 ? UNIT : 0;
    if ([0, 1, 2, 3].every((corner) => Math.abs(quad[2 + corner * 6 + axis]! - plane) <= 1))
      return side;
  }
  return NO_SIDE;
}

function packQuad(quad: readonly number[], sprite: number): number[] {
  const values = [sprite, quadSide(quad)];
  for (let corner = 0; corner < 4; corner++) {
    const at = 2 + corner * 6;
    const color = quad[at + 5]!;
    values.push(...quad.slice(at, at + 5), color & 0xffff, color >>> 16);
  }
  return values;
}

/**
 * Turns the recorded states into a base, and for every slider the blocks it
 * changes. Every recorded state is then rebuilt from that and compared.
 */
export function packStructure(
  raw: RawMultiblock,
  sprite: (number: number) => MultiblockSprite,
): { data: MultiblockData; report: PackReport } {
  const states = raw.states.map(({ set, cells }) => ({ set, cells: stateCells(cells) }));
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (const { cells } of states)
    for (let at = 0; at < cells.length; at += CELL_VALUES)
      for (let axis = 0; axis < 3; axis++) {
        low[axis] = Math.min(low[axis]!, cells[at + axis]!);
        high[axis] = Math.max(high[axis]!, cells[at + axis]!);
      }
  if (low[0] === Infinity) throw new Error(`${raw.name} has no blocks`);
  const size = high.map((value, axis) => value - low[axis]! + 1) as [number, number, number];
  if (size.some((length) => length > 1024)) throw new Error(`${raw.name} is too large: ${size}`);
  const [width, height, depth] = size;
  const volume = width * height * depth;

  const goods = new Numbering<string>();
  const sprites = new Numbering<number>();
  const quads = new Numbering<number[]>();
  const models = new Numbering<number[]>();
  const modelNumbers = raw.models.map((model) => {
    const list = model.map((quad) => {
      if (quad[0]! < 0) throw new Error(`${raw.name} uses a texture outside the block textures`);
      const packed = packQuad(quad, sprites.of(quad[0]!));
      return quads.of(packed, packed.join());
    });
    return models.of(list, list.join());
  });
  const elements = new Numbering<{ dot: number; slots: number[][] }>();
  // Some multiblocks build equal elements anew for every setting.
  const elementNumbers = raw.elements.map(({ dot = 0, candidates }) => {
    const element = { dot, slots: candidates.map((slot) => slot.map((id) => goods.of(id))) };
    return elements.of(element, JSON.stringify(element)) + 1;
  });
  const palette = new Numbering<[number, number]>();
  const recorded = states.map(({ set, cells }) => {
    const blocks = new Uint16Array(volume);
    const accepts = new Uint16Array(volume);
    for (let at = 0; at < cells.length; at += CELL_VALUES) {
      const [x, y, z] = [0, 1, 2].map((axis) => cells[at + axis]! - low[axis]!);
      const position = (y! * depth + z!) * width + x!;
      blocks[position] = palette.of([cells[at + 3]!, modelNumbers[cells[at + 4]!]!]) + 1;
      accepts[position] = elementNumbers[cells[at + 6]!] ?? 0;
    }
    return { settings: raw.controls.map(({ key }) => set[key] ?? 0), blocks, accepts };
  });
  if (palette.values.length > 0xffff) throw new Error(`${raw.name} has too many different blocks`);

  const blocks = raw.blocks.map((block): MultiblockBlock => ({
    // A placed machine drops with its settings, which make no other item of it.
    goods: block.item
      ? goods.of(block.item.startsWith(`${block.picked}:`) ? block.picked! : block.item)
      : -1,
    amount: block.amount ?? 1,
    group: block.group,
    picked: (block.picked ?? block.item) ? goods.of((block.picked ?? block.item)!) : -1,
    opaque: block.opaque,
    joins: false,
    name: block.name ?? block.pickedName ?? '',
  }));
  const faces = learnJoins(raw, states, blocks, low, size);
  const data: MultiblockData = {
    schemaVersion: 1,
    name: raw.name,
    size,
    controls: raw.controls.map(({ key, min, max, defined }) => ({ key, min, max, defined })),
    hints: raw.hints,
    blocks,
    elements: elements.values,
    goods: goods.values,
    palette: palette.values.flat(),
    cells: packGrid(recorded.map(({ settings, blocks }) => ({ settings, grid: blocks }))),
    accepts: packGrid(recorded.map(({ settings, accepts }) => ({ settings, grid: accepts }))),
    models: models.values,
    quads: new Uint8Array(Int16Array.from(quads.values.flat()).buffer),
    sprites: sprites.values.map(sprite),
  };

  const structure = new Structure(data);
  const count = (left: Uint16Array, right: Uint16Array) =>
    left.reduce((total, entry, at) => total + Number(entry !== right[at]), 0);
  const mismatches: PackReport['mismatches'] = [];
  let candidateDifferences = 0;
  for (const [index, { settings, blocks, accepts }] of recorded.entries()) {
    const different = count(structure.cells(settings), blocks);
    if (different) mismatches.push({ set: states[index]!.set, blocks: different });
    if (count(structure.accepts(settings), accepts)) candidateDifferences++;
  }
  return {
    data,
    report: {
      name: raw.name,
      blocks: recorded[0]!.blocks.reduce((count, entry) => count + Number(entry > 0), 0),
      states: states.length,
      mismatches,
      candidateDifferences,
      faceDifferences: faces,
      missing: [
        ...new Set(
          raw.blocks.flatMap((block) =>
            block.specialRenderer
              ? [`${block.name ?? block.block}${block.drawsNothingElse ? ' (invisible)' : ''}`]
              : [],
          ),
        ),
      ],
    },
  };
}

/**
 * The first state is the base. Every slider gets the positions it changes, and
 * its own list of them for each value of another slider that moves its blocks.
 */
function packGrid(
  states: ReadonlyArray<{ settings: number[]; grid: Uint16Array }>,
): MultiblockGrid {
  const { settings: first, grid: base } = states[0]!;
  const found = new Map(states.map(({ settings, grid }) => [settings.join(), grid]));
  const layers: MultiblockLayer[] = [];
  for (const control of first.keys()) {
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
    const plain = valuesFrom(first);
    const changes = changedPositions(base, plain);
    if (changes.includes(1)) layers.push(layer(control, from, changes, plain));
    for (let other = 0; other < control; other++)
      for (let value = first[other]! + 1; ; value++) {
        const settings = first.with(other, value);
        const start = found.get(settings.join());
        if (!start) break;
        const moved = valuesFrom(settings);
        // Fewer were recorded where both sliders do what they do alone.
        if (moved.length < plain.length) continue;
        const follows = moved.every((grid, index) =>
          grid.every((entry, at) => entry === (changes[at] ? plain[index]! : start)[at]),
        );
        if (!follows)
          layers.push({
            ...layer(control, from, changedPositions(start, moved), moved),
            when: [other, value],
          });
      }
  }
  return { runs: encodeRuns(base), layers };
}

function changedPositions(base: Uint16Array, values: readonly Uint16Array[]): Uint8Array {
  const changed = new Uint8Array(base.length);
  for (const grid of values)
    for (let at = 0; at < base.length; at++) if (grid[at] !== base[at]) changed[at] = 1;
  return changed;
}

function layer(
  control: number,
  from: number,
  changed: Uint8Array,
  values: readonly Uint16Array[],
): MultiblockLayer {
  return {
    control,
    from,
    positions: encodeRuns(changed),
    values: values.map((grid) => encodeRuns(grid.filter((_, at) => changed[at]))),
  };
}

/**
 * The game leaves out faces that touch a solid block. Glass and the like also
 * leave them out next to their own kind, which shows in the recorded faces.
 * Returns how many faces the two rules get wrong.
 */
function learnJoins(
  raw: RawMultiblock,
  states: ReadonlyArray<{ cells: Int32Array }>,
  blocks: MultiblockBlock[],
  low: readonly number[],
  size: readonly [number, number, number],
): number {
  const [width, height, depth] = size;
  const kinds = new Int32Array(width * height * depth).fill(-1);
  const { cells } = states[0]!;
  const place = (at: number, side?: number) => {
    const [x, y, z] = [0, 1, 2].map(
      (axis) => cells[at + axis]! - low[axis]! + (side === undefined ? 0 : SIDES[side]![axis]!),
    ) as [number, number, number];
    const inside = x >= 0 && y >= 0 && z >= 0 && x < width && y < height && z < depth;
    return inside ? (y * depth + z) * width + x : -1;
  };
  for (let at = 0; at < cells.length; at += CELL_VALUES) kinds[place(at)] = cells[at + 3]!;
  const sides = raw.models.map((model) => model.map(quadSide));
  /** Faces between two blocks of one kind: how many the game drew and left out. */
  const drawn = new Uint32Array(blocks.length);
  const left = new Uint32Array(blocks.length);
  let other = 0;
  for (let at = 0; at < cells.length; at += CELL_VALUES) {
    const mask = cells[at + 5]!;
    if (mask === -1) continue;
    const kind = cells[at + 3]!;
    for (const [quad, side] of sides[cells[at + 4]!]!.entries()) {
      const target = side === NO_SIDE ? -1 : place(at, side);
      const neighbor = target < 0 ? -1 : kinds[target]!;
      if (neighbor >= 0 && blocks[neighbor]!.opaque) continue;
      const shown = (mask >> quad) & 1;
      if (neighbor === kind) (shown ? drawn : left)[kind]!++;
      else if (!shown) other++;
    }
  }
  for (const [kind, block] of blocks.entries()) {
    block.joins = left[kind]! > drawn[kind]!;
    other += Math.min(left[kind]!, drawn[kind]!);
  }
  return other;
}
