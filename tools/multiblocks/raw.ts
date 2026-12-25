import { inflateSync } from 'node:zlib';

/** Counts up when BrowserMultiblockCapture.java writes something else. It has the same number. */
export const RECORDING_FORMAT = 3;

/** `index.json` of a recording. The first format was a plain list. */
export interface RawIndex {
  format: number;
  multiblocks: Array<{ name: string; controller: string; file: string }>;
}

/** What BrowserMultiblockCapture.java writes for one multiblock. */
export interface RawMultiblock {
  name: string;
  handler: string;
  controller: string;
  /**
   * `cut` is the last value in the game if the recording stops earlier. Some
   * states have values up to it, to check what the packer makes of the rest.
   */
  controls: Array<{ key: string; min: number; max: number; defined: boolean; cut?: number }>;
  hints: Record<string, string>;
  /** Goods, then the tier it opens with and the channels that tier is for. */
  components: Array<[goods: string, tier?: number, ...channels: string[]]>;
  blocks: Array<{
    item?: string;
    amount?: number;
    name?: string;
    group: 'hatch' | 'block' | 'controller';
    picked?: string;
    pickedName?: string;
    opaque: boolean;
    block: string;
    meta: number;
    drawsNothingElse?: boolean;
  }>;
  /**
   * Each quad: texture, 1 if a special renderer draws it or else 0, then x, y,
   * z, u, v and color of four corners.
   */
  models: number[][][];
  elements: Array<{ dot?: number; candidates: string[][] }>;
  states: Array<{ set: Record<string, number>; cells: string }>;
}

export interface RawSprite {
  name: string;
  file: string;
  width: number;
  height: number;
  frames?: number;
  animation?: Array<[number, number]>;
}

/** Numbers per block in a state: position, block, model, drawn quads (or -1) and element. */
export const CELL_VALUES = 7;

export function stateCells(cells: string): Int32Array {
  const bytes = inflateSync(Buffer.from(cells, 'base64'));
  return new Int32Array(Uint8Array.from(bytes).buffer);
}
