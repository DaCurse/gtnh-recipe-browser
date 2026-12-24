import { inflateSync } from 'node:zlib';

/** What BrowserMultiblockCapture.java writes for one multiblock. */
export interface RawMultiblock {
  name: string;
  handler: string;
  class: string;
  controller: string;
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
    specialRenderer?: string;
    drawsNothingElse?: boolean;
  }>;
  /** Each quad: texture, 0, then x, y, z, u, v and color of four corners. */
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

/** Numbers per block in a state: position, block, model, drawn quads and element. */
export const CELL_VALUES = 7;

export function stateCells(cells: string): Int32Array {
  const bytes = inflateSync(Buffer.from(cells, 'base64'));
  return new Int32Array(Uint8Array.from(bytes).buffer);
}
