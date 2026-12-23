/** Adaptive binary range coder. Whole numbers only, so every browser decodes the same. */

/** Each context keeps a fast and a slow estimate; the coder uses their average. */
export class Contexts {
  readonly fast: Uint16Array;
  readonly slow: Uint16Array;
  constructor(size: number) {
    this.fast = new Uint16Array(size).fill(32768);
    this.slow = new Uint16Array(size).fill(32768);
  }
}

/** One interface for writing, reading and measuring, so all three share the model. */
export interface BitCoder {
  /** Codes one bit. A reader ignores `bit` and returns the one it read. */
  bit(context: number, bit: number): number;
}

export class BitWriter implements BitCoder {
  private low = 0;
  private range = 0xffffffff;
  private cache = 0;
  private pending = 1;
  private readonly output: number[] = [];
  constructor(private readonly contexts: Contexts) {}

  bit(context: number, bit: number): number {
    const { fast, slow } = this.contexts;
    const bound = (this.range >>> 16) * ((fast[context]! + slow[context]!) >>> 1);
    if (bit) {
      this.range = bound;
      fast[context]! += (65504 - fast[context]!) >> 4;
      slow[context]! += (65504 - slow[context]!) >> 7;
    } else {
      this.low += bound;
      this.range = (this.range - bound) >>> 0;
      fast[context]! -= (fast[context]! - 32) >> 4;
      slow[context]! -= (slow[context]! - 32) >> 7;
    }
    while (this.range < 0x1000000) {
      this.range = (this.range << 8) >>> 0;
      this.shift();
    }
    return bit;
  }

  private shift(): void {
    if (this.low < 0xff000000 || this.low >= 2 ** 32) {
      const carry = this.low >= 2 ** 32 ? 1 : 0;
      let byte = this.cache;
      do {
        this.output.push((byte + carry) & 255);
        byte = 255;
      } while (--this.pending);
      this.cache = Math.floor(this.low / 0x1000000) & 255;
    }
    this.pending++;
    this.low = (this.low % 0x1000000) * 256;
  }

  finish(): Uint8Array {
    for (let index = 0; index < 5; index++) this.shift();
    return Uint8Array.from(this.output);
  }
}

export class BitReader implements BitCoder {
  private range = 0xffffffff;
  private code = 0;
  private offset = 1;
  private readonly fast: Uint16Array;
  private readonly slow: Uint16Array;
  constructor(
    contexts: Contexts,
    private readonly data: Uint8Array,
  ) {
    this.fast = contexts.fast;
    this.slow = contexts.slow;
    for (let index = 0; index < 4; index++) this.next();
  }

  private next(): void {
    const byte = this.offset < this.data.length ? this.data[this.offset]! : 0;
    this.offset++;
    this.code = ((this.code << 8) | byte) >>> 0;
  }

  bit(context: number): number {
    const fast = this.fast[context]!;
    const slow = this.slow[context]!;
    const bound = (this.range >>> 16) * ((fast + slow) >>> 1);
    let bit = 0;
    if (this.code < bound) {
      this.range = bound;
      this.fast[context] = fast + ((65504 - fast) >> 4);
      this.slow[context] = slow + ((65504 - slow) >> 7);
      bit = 1;
    } else {
      this.code = (this.code - bound) >>> 0;
      this.range = (this.range - bound) >>> 0;
      this.fast[context] = fast - ((fast - 32) >> 4);
      this.slow[context] = slow - ((slow - 32) >> 7);
    }
    while (this.range < 0x1000000) {
      this.range = (this.range << 8) >>> 0;
      this.next();
    }
    return bit;
  }
}

const COST = Float64Array.from({ length: 4097 }, (_, index) => -Math.log2(index / 4096));

/** Counts bits without writing them. Used by the builder to compare choices. */
export class BitCounter implements BitCoder {
  bits = 0;
  constructor(private readonly contexts: Contexts) {}

  bit(context: number, bit: number): number {
    const { fast, slow } = this.contexts;
    const one = (fast[context]! + slow[context]!) >>> 1;
    this.bits += Math.min(12, COST[(bit ? one : 65536 - one) >>> 4]!);
    if (bit) {
      fast[context]! += (65504 - fast[context]!) >> 4;
      slow[context]! += (65504 - slow[context]!) >> 7;
    } else {
      fast[context]! -= (fast[context]! - 32) >> 4;
      slow[context]! -= (slow[context]! - 32) >> 7;
    }
    return bit;
  }
}
