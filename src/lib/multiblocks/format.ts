/** What the packer writes and the app reads. See docs/multiblocks.md. */

import type { DatasetAsset } from '../dataset/datasetSchema';

export type MultiblockAsset = Pick<DatasetAsset, 'id' | 'url' | 'sha256' | 'bytes' | 'encoding'>;

export interface MultiblockVersions {
  schemaVersion: 1;
  versions: Array<{ gtnhVersion: string; root: MultiblockAsset }>;
}

/** Everything the app needs to list multiblocks: one file per game version. */
export interface MultiblockIndex {
  schemaVersion: 1;
  gtnhVersion: string;
  goods: string[];
  /** Slider names. Item entries refer to them by position. */
  channels: string[];
  /** Textures laid over the block under the pointer, the selected one, or both at once. */
  marks: Record<'hovered' | 'selected' | 'both', MultiblockSprite>;
  sheets: TextureSheet[];
  multiblocks: Array<{
    name: string;
    /** NEI handler class, which decides the tab. */
    handler: string;
    controller: number;
    part: MultiblockAsset;
    /** Different items in it as first shown, for the filter. */
    contents: number[];
  }>;
  /**
   * The multiblocks each item opens, as varints: goods, number of multiblocks,
   * then for each its position, the tier it opens with (0 for none), the
   * number of channels that tier is for, and those channels.
   */
  items: Uint8Array;
}

export interface TextureSheet extends MultiblockAsset {
  columns: number;
  /** Width and height of one cell. */
  cell: number;
}

interface MultiblockControl {
  /** `tier` or the name of a channel. */
  key: string;
  min: number;
  max: number;
  /** The channel can be set back to "Not set". */
  defined: boolean;
}

export type BlockGroup = 'hatch' | 'block' | 'controller';

export interface MultiblockBlock {
  /** The item in the component list and its amount per block. */
  goods: number;
  amount: number;
  group: BlockGroup;
  /** The item its tooltip shows. */
  picked: number;
  opaque: boolean;
  /** Blocks of the same kind hide the faces between them, like glass. */
  joins: boolean;
  name: string;
}

export interface MultiblockSprite {
  sheet: number;
  /** First cell. Frames follow each other. */
  cell: number;
  frames: number;
  /** Pairs of frame and duration in game ticks. */
  animation?: Array<[frame: number, ticks: number]>;
  translucent: boolean;
}

export interface MultiblockLayer {
  control: number;
  /** For when this other control has this value, which moves the blocks. */
  when?: [control: number, value: number];
  /** Runs of positions the control does not and does change, alternating. */
  positions: Uint8Array;
  /** Runs of the numbers at those positions, one list for each value after `from`. */
  from: number;
  values: Uint8Array[];
}

/** A number for every position along x, then z, then y, and how sliders change it. */
export interface MultiblockGrid {
  runs: Uint8Array;
  layers: MultiblockLayer[];
}

export interface MultiblockData {
  schemaVersion: 1;
  name: string;
  size: [x: number, y: number, z: number];
  controls: MultiblockControl[];
  hints: Record<string, string>;
  goods: string[];
  blocks: MultiblockBlock[];
  /** What a position accepts: slots of items that take turns, and its hint dot. */
  elements: Array<{ dot: number; slots: number[][] }>;
  /** Block and model of each palette entry. */
  palette: number[];
  /** Palette entries, counted from 1. 0 is air. */
  cells: MultiblockGrid;
  /** Elements, counted from 1. 0 is none. */
  accepts: MultiblockGrid;
  /** Quads of each model. */
  models: number[][];
  /** QUAD_VALUES 16-bit numbers for each quad: see `packQuad`. */
  quads: Uint8Array;
  sprites: MultiblockSprite[];
}

/** Sprite, side, then x, y, z, u, v, red+green, blue+alpha of four corners. */
export const QUAD_VALUES = 2 + 4 * 7;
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

export class VarintWriter {
  private readonly bytes: number[] = [];

  write(value: number): this {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Cannot store ${value}`);
    while (value > 127) {
      this.bytes.push((value % 128) | 128);
      value = Math.floor(value / 128);
    }
    this.bytes.push(value);
    return this;
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

export class VarintReader {
  private offset = 0;

  constructor(private readonly bytes: Uint8Array) {}

  get done(): boolean {
    return this.offset >= this.bytes.length;
  }

  read(): number {
    let value = 0;
    let scale = 1;
    while (true) {
      const byte = this.bytes[this.offset++];
      if (byte === undefined) throw new Error('The multiblock data ends too early');
      value += (byte & 127) * scale;
      if (byte < 128) return value;
      scale *= 128;
    }
  }
}

/** Pairs of a count and the value that repeats. */
export function encodeRuns(values: ArrayLike<number>): Uint8Array {
  const writer = new VarintWriter();
  for (let start = 0; start < values.length;) {
    let end = start + 1;
    while (end < values.length && values[end] === values[start]) end++;
    writer.write(end - start).write(values[start]!);
    start = end;
  }
  return writer.finish();
}

export function decodeRuns(bytes: Uint8Array, length: number): Uint16Array {
  const values = new Uint16Array(length);
  const reader = new VarintReader(bytes);
  let at = 0;
  while (!reader.done) {
    const count = reader.read();
    const value = reader.read();
    if (at + count > length) throw new Error('The multiblock data has too many blocks');
    values.fill(value, at, at + count);
    at += count;
  }
  if (at !== length) throw new Error('The multiblock data has too few blocks');
  return values;
}
