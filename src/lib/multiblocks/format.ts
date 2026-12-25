/** The multiblocks as parts of a dataset. See docs/multiblocks.md. */

export const MULTIBLOCKS_PART = 'multiblocks';
export const LIBRARY_PART = 'multiblock-library';
export const TEXTURES_PART = 'multiblock-textures';
export const FRAMES_PART = 'multiblock-frames';
export const structuresPart = (group: number) => `multiblock-structures-${group}`;

/** A multiblock an item opens. */
export interface MultiblockUse {
  multiblock: number;
  /** The tier it opens with, or 0, and the channels that tier is for. */
  tier: number;
  channels: string[];
}

/** Everything the app needs to list multiblocks. */
export interface MultiblockIndex {
  multiblocks: Array<{
    name: string;
    /** NEI handler class, which decides the tab. */
    handler: string;
    controller: string;
    /** The part with its structure. */
    group: number;
    /** Different items in it as first shown, for the filter. */
    contents: string[];
  }>;
  items: Array<{ goods: string; uses: MultiblockUse[] }>;
}

export type BlockGroup = 'hatch' | 'block' | 'controller';

export interface MultiblockShape {
  /** Side of the block it lies on, or NO_SIDE. */
  side: number;
  /** x, y, z, u and v of four corners, in units of 1/256 of a block or texture. */
  corners: number[];
  /** Tints and shading of the corners: red, green, blue and alpha from the lowest byte. */
  colors: number[];
}

export interface MultiblockKind {
  /** The item in the component list and its amount per block. */
  item: string | null;
  amount: number;
  group: BlockGroup;
  /** The item its tooltip shows. */
  picked: string | null;
  opaque: boolean;
  /** Blocks of the same kind hide the faces between them, like glass. */
  joins: boolean;
  name: string;
  /** Which of `modelSets` it uses, and its texture for each number there. */
  models: number;
  sprites: number[];
}

export interface MultiblockModel {
  shapes: number[];
  /** The texture of each shape, as a position in the `sprites` of the kind. */
  textures: number[];
}

export interface MultiblockSprite {
  size: number;
  translucent: boolean;
  /** Pairs of frame and duration in game ticks. */
  animation?: Array<[frame: number, ticks: number]>;
}

/** What multiblocks share: blocks, how they look, and what fits in their place. */
export interface MultiblockLibrary {
  shapes: MultiblockShape[];
  /** Kinds that differ only in their textures share a set. */
  modelSets: MultiblockModel[][];
  kinds: MultiblockKind[];
  sprites: MultiblockSprite[];
  /** What a position accepts: slots of items that take turns, and its hint dot. */
  elements: Array<{ dot: number; slots: number[] }>;
  slots: string[][];
  /** Textures laid over the block under the pointer, the selected one, or both at once. */
  marks: Record<'hovered' | 'selected' | 'both', number>;
}

/** The first picture of every sprite. Pixels are red, green, blue and alpha from the lowest byte. */
export interface MultiblockTextures {
  pictures: number[][];
}

/** All pictures of the sprites that move. */
export interface MultiblockFrames {
  sprites: Array<{ sprite: number; frames: number[][] }>;
}

interface MultiblockControl {
  /** `tier` or the name of a channel. */
  key: string;
  min: number;
  max: number;
  /** The channel can be set back to "Not set". */
  defined: boolean;
}

/** Equal values in a row, stored once. */
export interface Runs {
  counts: number[];
  values: number[];
}

export interface MultiblockLayer {
  control: number;
  /** For when other controls have these values, which moves the blocks. */
  when: Array<[control: number, value: number]>;
  /** The roles it changes, each as the number of roles skipped since the one before. */
  skips: number[];
  /** Their numbers for each value after `from`. */
  from: number;
  values: Runs[];
}

/** A number for every role, and how sliders change it. */
export interface MultiblockGrid {
  base: Runs;
  layers: MultiblockLayer[];
}

/** A slider that only adds more of the same level after some value. */
export interface MultiblockRepeats {
  control: number;
  /** The last value that the grids have. */
  after: number;
  /** The level that comes once more for each value after it. */
  level: number;
  /** The one that looks as if nothing were above it. */
  last: number;
  /** All levels at the last value. The game leaves out those above the top of its world. */
  height: number;
}

export interface MultiblockStructure {
  /** The item of the controller, which belongs to one multiblock only. */
  controller: string;
  /** Without the levels that `repeats` adds. */
  size: [x: number, y: number, z: number];
  controls: MultiblockControl[];
  hints: Array<{ dot: number; text: string }>;
  /** Library numbers of what the grids refer to. */
  kinds: number[];
  models: number[];
  elements: number[];
  /**
   * The role of every position along x, then z, then y. Positions that are
   * alike for every setting have the same role.
   */
  roles: Runs;
  /** Kinds and elements count from 1. 0 is air or nothing. */
  blocks: MultiblockGrid;
  /** Position in `models`, which holds numbers in the model set of the kind. */
  looks: MultiblockGrid;
  accepts: MultiblockGrid;
  repeats?: MultiblockRepeats;
}

/** One part, with several multiblocks. */
export interface MultiblockStructures {
  structures: MultiblockStructure[];
}

/** Side number of shapes that no neighbor hides. */
export const NO_SIDE = 6;
/** Coordinates count in 1/256 of a block or texture. */
export const UNIT = 256;

/** Neighbors in the order of the game's sides: down, up, north, south, west, east. */
export const SIDES: ReadonlyArray<readonly [number, number, number]> = [
  [0, -1, 0],
  [0, 1, 0],
  [0, 0, -1],
  [0, 0, 1],
  [-1, 0, 0],
  [1, 0, 0],
];

export function encodeRuns(list: ArrayLike<number>): Runs {
  const counts: number[] = [];
  const values: number[] = [];
  for (let start = 0; start < list.length;) {
    let end = start + 1;
    while (end < list.length && list[end] === list[start]) end++;
    counts.push(end - start);
    values.push(list[start]!);
    start = end;
  }
  return { counts, values };
}

export function decodeRuns({ counts, values }: Runs): Uint32Array {
  const list = new Uint32Array(counts.reduce((total, count) => total + count, 0));
  let at = 0;
  for (const [index, count] of counts.entries()) list.fill(values[index]!, at, (at += count));
  return list;
}
