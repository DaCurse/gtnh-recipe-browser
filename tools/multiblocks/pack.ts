/** Turns the recording of a game version into the multiblock parts of its dataset. */
import { createHash } from 'node:crypto';
import {
  LIBRARY_PART,
  MULTIBLOCKS_PART,
  NO_SIDE,
  SIDES,
  structuresPart,
  UNIT,
  type MultiblockIndex,
  type MultiblockKind,
  type MultiblockLibrary,
  type MultiblockModel,
  type MultiblockRepeats,
  type MultiblockShape,
  type MultiblockStructure,
  type MultiblockStructures,
} from '../../src/lib/multiblocks/format';
import { SHAPE_BITS, Structure } from '../../src/lib/multiblocks/structure';
import { findRoles, packGrid } from './grids';
import { CELL_VALUES, stateCells, type RawMultiblock } from './raw';
import { repeatedLevel } from './repeat';

export interface PackReport {
  name: string;
  /** NEI handler class, which decides the tab. */
  handler: string;
  controller: string;
  blocks: number;
  states: number;
  /** Settings whose blocks the packed data gets wrong, with the number of blocks. */
  mismatches: Array<{ set: Record<string, number>; blocks: number }>;
  /** Settings that show another of the hatches that fit in a place, or the hatch in another casing, with the number of places. */
  otherHatches: PackReport['mismatches'];
  /** Settings where a position lists other candidates than in the game. */
  candidateDifferences: number;
  /** Blocks that the game draws only with a special renderer, so they are not visible here. */
  invisible: string[];
  /** See-through blocks that touch their own kind, but no multiblock has the faces in between. */
  unmeasured: string[];
  /** Sliders that stop before the game's because no level repeats, with the last value there. */
  cut: Array<{ key: string; max: number; game: number }>;
}

export interface PackedMultiblocks {
  /** Everything but the textures, by the name of the dataset part. */
  parts: Map<string, unknown>;
  reports: PackReport[];
}

type Triple = [number, number, number];

/** Gives every different value a number, in order of appearance. */
class Numbering<T> {
  readonly values: T[] = [];
  private readonly numbers = new Map<string, number>();

  of(value: T, key = JSON.stringify(value)): number {
    let number = this.numbers.get(key);
    if (number === undefined) {
      number = this.values.length;
      this.numbers.set(key, number);
      this.values.push(value);
    }
    return number;
  }
}

/** The side of the block a quad lies on, or NO_SIDE. Special renderers draw every side always. */
function quadSide(quad: readonly number[]): number {
  if (quad[1]) return NO_SIDE;
  for (const [side, normal] of SIDES.entries()) {
    const axis = normal.findIndex((value) => value !== 0);
    const plane = normal[axis]! > 0 ? UNIT : 0;
    if ([0, 1, 2, 3].every((corner) => Math.abs(quad[2 + corner * 6 + axis]! - plane) <= 1))
      return side;
  }
  return NO_SIDE;
}

function shapeOf(quad: readonly number[]): MultiblockShape {
  const corners = [2, 8, 14, 20];
  return {
    side: quadSide(quad),
    corners: corners.flatMap((at) => quad.slice(at, at + 5)),
    colors: corners.map((at) => quad[at + 5]! >>> 0),
  };
}

/** A model as recorded: a shape and a texture for each quad. */
interface Look {
  shapes: number[];
  /** Textures as the game numbers them. */
  textures: number[];
  key: string;
}

interface Kind {
  block: Omit<MultiblockKind, 'models' | 'sprites' | 'joins'>;
  looks: Map<string, Look>;
  /** Faces between two blocks of the kind: how many the game drew and left out. */
  drawn: number;
  left: number;
}

interface State {
  set: Record<string, number>;
  settings: number[];
  /** Kinds and elements count from 1. */
  kinds: Uint16Array;
  looks: Uint16Array;
  elements: Uint16Array;
}

/**
 * GregTech places some anvils with a damage that no anvil item has. Items have
 * 0 to 2, so anything above is the anvil as crafted.
 */
const existingItem = (id: string | undefined) => id?.replace(/(anvil):(?:[3-9]|\d\d+)$/i, '$1:0');

interface Recorded {
  raw: Pick<RawMultiblock, 'name' | 'handler' | 'controller' | 'controls' | 'hints'>;
  components: RawMultiblock['components'];
  size: Triple;
  looks: Look[];
  states: State[];
  /** States of a long slider beyond its recorded part, which the packed data has to match. */
  samples: State[];
  repeats?: MultiblockRepeats;
  /** See-through kinds that touch their own kind in some setting. */
  touching: ReadonlySet<number>;
  report: PackReport;
}

function boundsOf(name: string, states: readonly Int32Array[]): { low: Triple; size: Triple } {
  const low: Triple = [Infinity, Infinity, Infinity];
  const high: Triple = [-Infinity, -Infinity, -Infinity];
  for (const cells of states)
    for (let at = 0; at < cells.length; at += CELL_VALUES)
      for (let axis = 0; axis < 3; axis++) {
        low[axis] = Math.min(low[axis]!, cells[at + axis]!);
        high[axis] = Math.max(high[axis]!, cells[at + axis]!);
      }
  const size = high.map((value, axis) => value - low[axis]! + 1) as Triple;
  if (size.some((length) => length > 1024)) throw new Error(`${name} is too large: ${size}`);
  return { low, size };
}

/** The first of some positions along x, then z, then y. */
const place = ([width, , depth]: Triple, [x, y, z]: Triple) => (y * depth + z) * width + x;

const GROUPS = 16;

/** By controller, so a new multiblock leaves the others where they are. */
const groupOf = (controller: string): number =>
  createHash('sha256').update(controller).digest().readUInt32BE() % GROUPS;

export class MultiblockPacker {
  private readonly shapes = new Numbering<MultiblockShape>();
  private readonly kinds = new Numbering<Kind>();
  private readonly elements = new Numbering<{ dot: number; slots: number[] }>();
  private readonly slots = new Numbering<string[]>();
  private readonly recorded: Recorded[] = [];

  /**
   * `sprite` gives the number that a recorded texture has in the dataset, and
   * `rank` its place in the order that pairs the textures of similar blocks.
   */
  constructor(
    private readonly sprite: (recorded: number) => number,
    private readonly rank: (recorded: number) => number = (recorded) => recorded,
  ) {}

  /** Returns false for a multiblock that the game shows without any blocks. */
  add(raw: RawMultiblock): boolean {
    if (!raw.blocks.length) return false;
    if (this.recorded.some((other) => other.raw.controller === raw.controller))
      throw new Error(`${raw.name} has the controller of another multiblock`);
    const looks = raw.models.map((model): Look => {
      const textures = model.map(([texture]) => texture!);
      if (textures.some((texture) => texture < 0))
        throw new Error(`${raw.name} uses a texture outside the block textures`);
      const shapes = model.map((quad) => this.shapes.of(shapeOf(quad)));
      return { shapes, textures, key: `${shapes.join()}|${textures.join()}` };
    });
    const kinds = raw.blocks.map((block) => {
      // A placed machine drops with its settings, which make no other item of it.
      const picked = existingItem(block.picked);
      const item = block.item?.startsWith(`${block.picked}:`) ? picked : existingItem(block.item);
      const entry: Kind['block'] = {
        item: item ?? null,
        amount: block.amount ?? 1,
        group: block.group,
        picked: picked ?? item ?? null,
        opaque: block.opaque,
        name: block.name ?? block.pickedName ?? '',
      };
      return this.kinds.of(
        { block: entry, looks: new Map(), drawn: 0, left: 0 },
        JSON.stringify([entry, block.block, block.meta]),
      );
    });
    // Some multiblocks build equal elements anew for every setting.
    const elements = raw.elements.map(({ dot = 0, candidates }) =>
      this.elements.of({ dot, slots: candidates.map((slot) => this.slots.of(slot)) }),
    );
    const long = raw.controls.findIndex(({ cut }) => cut);
    const isSample = ({ set }: RawMultiblock['states'][number]) =>
      raw.controls.some(({ key, max, cut }) => cut && (set[key] ?? 0) > max);
    const recordedStates = raw.states.filter((state) => !isSample(state));
    const cells = recordedStates.map((state) => stateCells(state.cells));
    const { low, size } = boundsOf(raw.name, cells);
    const stateOf = (set: State['set'], numbers: Int32Array, size: Triple): State => {
      const volume = size[0] * size[1] * size[2];
      const state: State = {
        set,
        settings: raw.controls.map(({ key }) => set[key] ?? 0),
        kinds: new Uint16Array(volume),
        looks: new Uint16Array(volume),
        elements: new Uint16Array(volume),
      };
      for (let at = 0; at < numbers.length; at += CELL_VALUES) {
        const target = low.map((value, axis) => numbers[at + axis]! - value) as Triple;
        if (target.some((value, axis) => value < 0 || value >= size[axis]!))
          throw new Error(`${raw.name} is larger than its recorded part at ${JSON.stringify(set)}`);
        const position = place(size, target);
        const kind = kinds[numbers[at + 3]!]!;
        const look = looks[numbers[at + 4]!]!;
        this.kinds.values[kind]!.looks.set(look.key, look);
        state.kinds[position] = kind + 1;
        state.looks[position] = numbers[at + 4]!;
        state.elements[position] = numbers[at + 6]! < 0 ? 0 : elements[numbers[at + 6]!]! + 1;
      }
      return state;
    };
    const states = recordedStates.map(({ set }, index) => stateOf(set, cells[index]!, size));
    let repeats: MultiblockRepeats | undefined;
    const samples: State[] = [];
    if (raw.controls.filter(({ cut }) => cut).length === 1) {
      const { max, cut } = raw.controls[long]!;
      const first = states[0]!.settings;
      const last = states.find(({ settings }) =>
        settings.every((value, control) => value === (control === long ? max : first[control])),
      )!;
      const repeated = repeatedLevel(size, [last.kinds, last.looks, last.elements]);
      if (repeated) {
        const checks = raw.states
          .filter(isSample)
          .map((state) => ({ set: state.set, cells: stateCells(state.cells) }));
        if (!checks.some(({ set }) => set[raw.controls[long]!.key] === cut))
          throw new Error(`${raw.name} has nothing to check its levels with`);
        const all = boundsOf(raw.name, [...cells, ...checks.map(({ cells }) => cells)]).size;
        repeats = { control: long, after: max, ...repeated, height: all[1] };
        const whole: Triple = [size[0], all[1], size[2]];
        samples.push(...checks.map(({ set, cells }) => stateOf(set, cells, whole)));
      }
    }
    this.recorded.push({
      raw,
      components: raw.components,
      size,
      looks,
      states,
      samples,
      repeats,
      touching: this.countFaces(raw, cells, low, size, kinds),
      report: {
        name: raw.name,
        handler: raw.handler,
        controller: raw.controller,
        blocks: cells[0]!.length / CELL_VALUES,
        states: states.length + samples.length,
        mismatches: [],
        otherHatches: [],
        candidateDifferences: 0,
        unmeasured: [],
        cut: raw.controls.flatMap(({ key, max, cut }) =>
          cut && !repeats ? [{ key, max, game: cut }] : [],
        ),
        invisible: [
          ...new Set(
            raw.blocks.flatMap(({ drawsNothingElse, name, block }) =>
              drawsNothingElse ? [name ?? block] : [],
            ),
          ),
        ],
      },
    });
    return true;
  }

  /**
   * The game leaves out faces that touch a solid block. Glass and the like also
   * leave them out next to their own kind, which shows in the recorded faces.
   * Only the settings that bring something new have them. Returns the kinds that
   * touch their own in any setting.
   */
  private countFaces(
    raw: RawMultiblock,
    states: readonly Int32Array[],
    low: Triple,
    size: Triple,
    kinds: readonly number[],
  ): Set<number> {
    const clear = raw.blocks.map(({ opaque }) => !opaque);
    const touching = new Set<number>();
    if (!clear.includes(true)) return touching;
    const [width, , depth] = size;
    const steps = SIDES.map(([x, y, z]) => (y * depth + z) * width + x);
    const sides = raw.models.map((model) => model.map(quadSide));
    const blocks = new Int32Array(size[0] * size[1] * size[2]);
    for (const cells of states) {
      blocks.fill(-1);
      const places: number[] = [];
      for (let at = 0; at < cells.length; at += CELL_VALUES) {
        const target = low.map((value, axis) => cells[at + axis]! - value) as Triple;
        places.push(place(size, target));
        blocks[places.at(-1)!] = cells[at + 3]!;
      }
      for (const [index, position] of places.entries()) {
        const at = index * CELL_VALUES;
        const block = cells[at + 3]!;
        const mask = cells[at + 5]!;
        if (!clear[block] || (mask === -1 && touching.has(kinds[block]!))) continue;
        for (const [quad, side] of sides[cells[at + 4]!]!.entries()) {
          if (side === NO_SIDE) continue;
          const inside = SIDES[side]!.every((step, axis) => {
            const next = cells[at + axis]! - low[axis]! + step;
            return next >= 0 && next < size[axis]!;
          });
          const neighbor = inside ? blocks[position + steps[side]!]! : -1;
          if (neighbor < 0 || kinds[neighbor] !== kinds[block]) continue;
          touching.add(kinds[block]!);
          if (mask === -1) continue;
          this.kinds.values[kinds[block]!]![(mask >> quad) & 1 ? 'drawn' : 'left']++;
        }
      }
    }
    return touching;
  }

  /**
   * Kinds that differ only in their textures share a set of models. It has what
   * any of them showed, because another setting can give a glass the
   * connections that only another glass had in the recording. The textures of
   * each glass have the same names in a folder of their own, and their order
   * pairs them up. Two of a kind can look the same, so they keep their places.
   */
  private modelSets(): {
    sets: MultiblockModel[][];
    numbers: Array<{ models: number; sprites: number[]; looks: Map<string, number> }>;
  } {
    const sets = new Map<string, { models: Map<string, MultiblockModel>; number: number }>();
    const kinds = this.kinds.values.map(({ looks }) => {
      const list = [...looks.values()];
      const textures = [...new Set(list.flatMap((look) => look.textures))].sort(
        (left, right) => this.rank(left) - this.rank(right),
      );
      const outlines = [...new Set(list.map(({ shapes }) => shapes.join()))].sort();
      const key = `${textures.length}|${outlines.join('|')}`;
      const set = sets.get(key) ?? { models: new Map(), number: sets.size };
      sets.set(key, set);
      const models = list.map((look) => {
        const model = {
          shapes: look.shapes,
          textures: look.textures.map((texture) => textures.indexOf(texture)),
        };
        const name = JSON.stringify(model);
        set.models.set(name, model);
        return [look.key, name] as const;
      });
      return { set, sprites: textures.map(this.sprite), models };
    });
    const places = [...sets.values()].map(({ models }) =>
      [...models].sort(
        ([, left], [, right]) =>
          compare(left.shapes, right.shapes) || compare(left.textures, right.textures),
      ),
    );
    return {
      sets: places.map((models) => models.map(([, model]) => model)),
      numbers: kinds.map(({ set, sprites, models }) => {
        const order = new Map(places[set.number]!.map(([name], index) => [name, index]));
        return {
          models: set.number,
          sprites,
          looks: new Map(models.map(([key, name]) => [key, order.get(name)!])),
        };
      }),
    };
  }

  finish(options: {
    sprites: MultiblockLibrary['sprites'];
    marks: MultiblockLibrary['marks'];
  }): PackedMultiblocks {
    if (this.shapes.values.length > 1 << SHAPE_BITS)
      throw new Error(`${this.shapes.values.length} shapes are more than faces can refer to`);
    const { sets, numbers } = this.modelSets();
    const library: MultiblockLibrary = {
      shapes: this.shapes.values,
      modelSets: sets,
      kinds: this.kinds.values.map(({ block, drawn, left }, index) => ({
        ...block,
        joins: left > drawn,
        models: numbers[index]!.models,
        sprites: numbers[index]!.sprites,
      })),
      sprites: options.sprites,
      elements: this.elements.values,
      slots: this.slots.values,
      marks: options.marks,
    };
    const groups = new Map<number, MultiblockStructure[]>();
    const index: MultiblockIndex = { multiblocks: [], items: [] };
    const items = new Map<string, MultiblockIndex['items'][number]['uses']>();
    for (const [multiblock, recorded] of this.recorded.entries()) {
      const { raw, states, samples, report, touching } = recorded;
      report.unmeasured = [...touching].flatMap((kind) => {
        const { block, drawn, left } = this.kinds.values[kind]!;
        return drawn + left ? [] : [block.name];
      });
      const looks = [...states, ...samples].map(({ kinds, looks }) =>
        looks.map((look, position) => {
          const kind = kinds[position]!;
          return kind ? numbers[kind - 1]!.looks.get(recorded.looks[look]!.key)! : 0;
        }),
      );
      const structure = packStructure(recorded, looks);
      check(new Structure(structure, library), recorded, looks, this.sprite);
      const group = groupOf(raw.controller);
      groups.set(group, [...(groups.get(group) ?? []), structure]);
      const kinds = new Set(states[0]!.kinds);
      kinds.delete(0);
      index.multiblocks.push({
        name: raw.name,
        handler: raw.handler,
        controller: raw.controller,
        group,
        contents: [...new Set([...kinds].flatMap((kind) => library.kinds[kind - 1]!.item ?? []))],
      });
      for (const [goods, tier = 0, ...channels] of recorded.components)
        items.set(goods, [...(items.get(goods) ?? []), { multiblock, tier, channels }]);
    }
    index.items = [...items].map(([goods, uses]) => ({ goods, uses }));
    const parts = new Map<string, unknown>([
      [MULTIBLOCKS_PART, index],
      [LIBRARY_PART, library],
    ]);
    for (const [group, structures] of [...groups].sort(([left], [right]) => left - right))
      parts.set(structuresPart(group), { structures } satisfies MultiblockStructures);
    return { parts, reports: this.recorded.map(({ report }) => report) };
  }
}

/** `looks` are the model numbers in the set of the kind, for every state and position. */
function packStructure(
  { raw, size, states, repeats }: Recorded,
  looks: readonly Uint16Array[],
): MultiblockStructure {
  const [kinds, models, elements] = [0, 1, 2].map(() => new Numbering<number>()) as [
    Numbering<number>,
    Numbering<number>,
    Numbering<number>,
  ];
  const grids = states.map(({ settings, ...state }, index) => ({
    settings,
    blocks: state.kinds.map((kind) => (kind ? kinds.of(kind - 1) + 1 : 0)),
    looks: looks[index]!.map((look, position) => (state.kinds[position] ? models.of(look) : 0)),
    accepts: state.elements.map((element) => (element ? elements.of(element - 1) + 1 : 0)),
  }));
  const { roles, pick } = findRoles(
    size[0] * size[1] * size[2],
    grids.flatMap(({ blocks, looks, accepts }) => [blocks, looks, accepts]),
  );
  const pack = (name: 'blocks' | 'looks' | 'accepts') =>
    packGrid(grids.map((state) => ({ settings: state.settings, grid: pick(state[name]) })));
  return {
    controller: raw.controller,
    size,
    controls: raw.controls.map(({ key, min, max, defined, cut }) => ({
      key,
      min,
      max: (repeats && cut) || max,
      defined,
    })),
    hints: Object.entries(raw.hints).map(([dot, text]) => ({ dot: Number(dot), text })),
    kinds: kinds.values,
    models: models.values,
    elements: elements.values,
    roles,
    blocks: pack('blocks'),
    looks: pack('looks'),
    accepts: pack('accepts'),
    ...(repeats ? { repeats } : {}),
  };
}

/** Rebuilds every recorded setting from the packed structure. */
function check(
  structure: Structure,
  { states, samples, report, looks: models }: Recorded,
  looks: readonly Uint16Array[],
  sprite: (recorded: number) => number,
): void {
  const { library, data } = structure;
  /** Whether a block has the textures that the game gave it, by kind and recorded model. */
  const textured = new Map<string, boolean>();
  const hasTextures = (kind: MultiblockKind, model: MultiblockModel, name: string, look: Look) => {
    let right = textured.get(name);
    if (right === undefined) {
      right = model.textures.every(
        (texture, index) => kind.sprites[texture] === sprite(look.textures[index]!),
      );
      textured.set(name, right);
    }
    return right;
  };
  const fits = (element: number, item: string | null | undefined) =>
    Boolean(
      item &&
      element &&
      library.elements[element - 1]!.slots.some((slot) => library.slots[slot]!.includes(item)),
    );
  for (const [index, state] of [...states, ...samples].entries()) {
    const { set, settings, kinds, elements, looks: recorded } = state;
    let blocks = 0;
    let hatches = 0;
    for (const [position, entry] of structure.cells(settings).entries()) {
      const kind = kinds[position]!;
      if (!kind && !entry) continue;
      const expected = kind ? library.kinds[kind - 1]! : undefined;
      const right =
        entry &&
        expected &&
        structure.kind(entry) === expected &&
        structure.model(entry) === library.modelSets[expected.models]![looks[index]![position]!] &&
        hasTextures(
          expected,
          structure.model(entry),
          `${kind} ${recorded[position]!}`,
          models[recorded[position]!]!,
        );
      if (right) continue;
      const shown = entry ? structure.kind(entry).item : undefined;
      if (fits(elements[position]!, shown) && fits(elements[position]!, expected?.item)) hatches++;
      else blocks++;
    }
    // The first setting is stored as it is.
    if ((blocks || hatches) && !index)
      throw new Error(`${report.name} was packed wrongly: ${blocks + hatches} blocks`);
    if (blocks) report.mismatches.push({ set, blocks });
    if (hatches) report.otherHatches.push({ set, blocks: hatches });
    const accepted = structure.accepts(settings);
    if (
      accepted.some(
        (element, at) => (element ? data.elements[element - 1]! + 1 : 0) !== (elements[at] ?? 0),
      )
    )
      report.candidateDifferences++;
  }
}

function compare(left: readonly number[], right: readonly number[]): number {
  for (const [index, value] of left.entries())
    if (value !== right[index]) return value - (right[index] ?? -1);
  return left.length - right.length;
}
