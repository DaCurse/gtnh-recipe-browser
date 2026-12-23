/**
 * Lossless codec for game icons. An icon is described by what it shares with up
 * to three earlier icons of its pack:
 *
 * - `same` and `other` show many of the same pixels.
 * - `shape` has the same drawing in other colors. The codec learns which color
 *   replaces which while it draws.
 *
 * A pixel is first compared with these icons and with its neighbors. Only a
 * pixel that matches none of them is stored as a color.
 */
import { BitReader, BitWriter, BitCounter, Contexts, type BitCoder } from './rangeCoder';

/** RGBA pixels, one number each, with 0 for every transparent pixel. */
export type IconPixels = Uint32Array;

export interface IconReferences {
  same: number | null;
  other: number | null;
  shape: number | null;
}

/** How a color that matches nothing is predicted. */
const enum Prediction {
  /** The shape's color in this icon's tint. */
  Tint,
  /** The neighbors. */
  Neighbors,
  /** The neighbors' difference from `same`. */
  SameDifference,
  /** The neighbors' difference from `shape`. */
  ShapeDifference,
}
const PREDICTIONS = 4;

const MASK_EQUAL = 10;
const MASK = 100;
const OPAQUE = 300;
const ALPHA = 400;
const MATCH = 1024;
const COLOR = 20_000;
const COLOR_CONTEXTS = 4096;
const CONTEXTS = COLOR + PREDICTIONS * 4 * 3 * COLOR_CONTEXTS;

/** `hit` values next to the number of the matching candidate. */
const STORED = 8;
const OUTSIDE = 9;

const opaque = (color: number) => color >>> 24;

/** A small hash table from a color of `shape` to the color that replaces it. */
class ColorTable {
  private readonly keys: Uint32Array;
  private readonly colors: Uint32Array;
  private readonly owner: Uint32Array;
  private readonly mask: number;
  private icon = 0;
  constructor(pixels: number) {
    this.keys = new Uint32Array(pixels * 2);
    this.colors = new Uint32Array(pixels * 2);
    this.owner = new Uint32Array(pixels * 2);
    this.mask = pixels * 2 - 1;
  }

  clear(): void {
    this.icon++;
  }

  /** The slot of a color. It is empty while `has` is false. */
  slot(color: number): number {
    let slot = (Math.imul(color, 0x9e3779b1) >>> 16) & this.mask;
    while (this.owner[slot] === this.icon && this.keys[slot] !== color)
      slot = (slot + 1) & this.mask;
    return slot;
  }

  has(slot: number): boolean {
    return this.owner[slot] === this.icon;
  }

  get(slot: number): number {
    return this.colors[slot]!;
  }

  set(slot: number, color: number, replacement: number): void {
    this.owner[slot] = this.icon;
    this.keys[slot] = color;
    this.colors[slot] = replacement;
  }
}

class IconModel {
  private readonly hit: Uint8Array;
  private readonly error: Uint8Array;
  private readonly table: ColorTable;
  private readonly candidates = new Uint32Array(7);
  /** Running sums of this icon's and the shape's colors: their ratio is the tint. */
  private readonly tint = new Int32Array(3);
  private readonly shapeTint = new Int32Array(3);

  constructor(private readonly size: number) {
    this.hit = new Uint8Array(size * size);
    this.error = new Uint8Array(size * size);
    this.table = new ColorTable(size * size);
  }

  /** Codes one icon. A reader fills `icon` in, a writer reads it. */
  code(
    coder: BitCoder,
    reading: boolean,
    icon: IconPixels,
    prediction: Prediction,
    same: IconPixels | null,
    other: IconPixels | null,
    shape: IconPixels | null,
  ): void {
    const { size, hit, error, table, candidates, tint, shapeTint } = this;
    const pixels = size * size;
    table.clear();
    tint.fill(256);
    shapeTint.fill(256);

    const outline = same ?? shape;
    let sameOutline = 0;
    if (outline) {
      if (!reading) {
        sameOutline = 1;
        for (let p = 0; p < pixels && sameOutline; p++)
          if ((icon[p] === 0) !== (outline[p] === 0)) sameOutline = 0;
      }
      sameOutline = coder.bit(MASK_EQUAL, sameOutline);
    }
    const reference =
      prediction === Prediction.SameDifference
        ? same
        : prediction === Prediction.ShapeDifference
          ? shape
          : null;

    for (let p = 0; p < pixels; p++) {
      const x = p % size;
      const below = p >= size;
      const value = icon[p]!;
      const west = x ? icon[p - 1]! : 0;
      const north = below ? icon[p - size]! : 0;
      const northWest = x && below ? icon[p - size - 1]! : 0;
      const northEast = x < size - 1 && below ? icon[p - size + 1]! : 0;

      let visible: number;
      if (sameOutline) visible = outline![p] ? 1 : 0;
      else
        visible = coder.bit(
          MASK +
            (west ? 1 : 0) +
            (north ? 2 : 0) +
            (northWest ? 4 : 0) +
            (northEast ? 8 : 0) +
            (outline ? (outline[p] ? 16 : 32) : 0) +
            (x > 1 && icon[p - 2] ? 64 : 0),
          value ? 1 : 0,
        );
      if (!visible) {
        if (reading) icon[p] = 0;
        hit[p] = OUTSIDE;
        error[p] = 0;
        continue;
      }

      const shapeColor = shape ? shape[p]! : 0;
      const slot = shape ? table.slot(shapeColor) : 0;
      const known = shape !== null && table.has(slot);
      const drawing = shape
        ? (x && shapeColor === shape[p - 1] ? 1 : 0) |
          (below && shapeColor === shape[p - size] ? 2 : 0)
        : 0;
      candidates[0] = known ? table.get(slot) : 0;
      candidates[1] = same ? same[p]! : 0;
      candidates[2] = other ? other[p]! : 0;
      candidates[3] = west;
      candidates[4] = north;
      candidates[5] = northWest;
      candidates[6] = northEast;

      const westHit = x ? hit[p - 1]! : OUTSIDE;
      const northHit = below ? hit[p - size]! : OUTSIDE;
      const stored = ((westHit >= STORED ? 1 : 0) + (northHit >= STORED ? 2 : 0)) * 3;
      let color = 0;
      let tried = 0;
      for (let k = 0; k < 7 && !color; k++) {
        const candidate = candidates[k]!;
        if (!candidate) continue;
        let repeated = false;
        for (let j = 0; j < k && !repeated; j++) repeated = candidates[j] === candidate;
        if (repeated) continue;
        const agreeing =
          (k < 1 && candidates[1] === candidate ? 1 : 0) +
          (k < 2 && candidates[2] === candidate ? 2 : 0) +
          (k < 3 && west === candidate ? 4 : 0) +
          (k < 4 && north === candidate ? 8 : 0);
        const context =
          MATCH +
          ((((k * 16 + agreeing) * 4 + drawing) * 4 +
            (westHit === k ? 1 : 0) +
            (northHit === k ? 2 : 0)) *
            12 +
            stored +
            Math.min(tried, 2));
        if (coder.bit(context, value === candidate ? 1 : 0)) {
          color = candidate;
          hit[p] = k;
          error[p] = 0;
        }
        tried++;
      }

      if (!color) {
        hit[p] = STORED;
        const nearErrors = (x ? error[p - 1]! : 0) + (below ? error[p - size]! : 0);
        const noise = Math.min(3, nearErrors >> 2);
        const base = reference ? reference[p]! : 0;
        const baseWest = base && x ? reference![p - 1]! : 0;
        const baseNorth = base && below ? reference![p - size]! : 0;
        const baseNorthWest = base && x && below ? reference![p - size - 1]! : 0;
        const hasWest = west !== 0 && (!base || baseWest !== 0);
        const hasNorth = north !== 0 && (!base || baseNorth !== 0);
        const hasNorthWest = northWest !== 0 && (!base || baseNorthWest !== 0);
        let greenError = 0;
        let magnitude = 0;
        let total = 0;
        // Green first: the errors of red and blue follow it.
        for (let step = 0; step < 3; step++) {
          const channel = step === 0 ? 1 : step === 1 ? 0 : 2;
          const shift = channel * 8;
          let expected: number;
          if (prediction === Prediction.Tint && shapeColor)
            expected = Math.floor(
              (((shapeColor >>> shift) & 255) * tint[channel]!) / shapeTint[channel]! + 0.5,
            );
          else {
            const w = ((west >>> shift) & 255) - ((baseWest >>> shift) & 255);
            const n = ((north >>> shift) & 255) - ((baseNorth >>> shift) & 255);
            const nw = ((northWest >>> shift) & 255) - ((baseNorthWest >>> shift) & 255);
            if (hasWest && hasNorth) {
              if (!hasNorthWest) expected = (w + n) >> 1;
              else if (nw >= Math.max(w, n)) expected = Math.min(w, n);
              else if (nw <= Math.min(w, n)) expected = Math.max(w, n);
              else expected = w + n - nw;
            } else if (hasWest) expected = w;
            else if (hasNorth) expected = n;
            else expected = base ? 0 : (northEast >>> shift) & 255;
            expected += (base >>> shift) & 255;
          }
          expected = Math.max(0, Math.min(255, expected + greenError));

          const contexts =
            COLOR +
            ((prediction * 4 + noise) * 3 + step) * COLOR_CONTEXTS +
            (step ? Math.min(5, magnitude) * 640 : 0);
          let difference = 0;
          if (!reading) {
            const signed = (((value >>> shift) & 255) - expected) & 255;
            difference = signed < 128 ? signed * 2 : (255 - signed) * 2 + 1;
          }
          const digits = 32 - Math.clz32(difference);
          magnitude = 0;
          while (magnitude < 8 && coder.bit(contexts + magnitude, digits > magnitude ? 1 : 0))
            magnitude++;
          if (magnitude > 1) {
            let read = 1;
            for (let bit = magnitude - 2; bit >= 0; bit--)
              read =
                read * 2 +
                coder.bit(
                  bit >= magnitude - 4
                    ? contexts + 16 + magnitude * 64 + read
                    : contexts + 10 + (bit % 4),
                  (difference >>> bit) & 1,
                );
            difference = read;
          } else difference = magnitude;
          const wrong = difference & 1 ? -((difference + 1) >> 1) : difference >> 1;
          color |= ((expected + wrong) & 255) << shift;
          total += Math.abs(wrong);
          if (step === 0) greenError = wrong;
        }
        error[p] = Math.min(255, total);
        let alpha = 255;
        const westAlpha = opaque(west);
        if (
          !coder.bit(
            OPAQUE + (westAlpha === 255 || !westAlpha ? 0 : 1),
            opaque(value) === 255 ? 1 : 0,
          )
        ) {
          let read = 1;
          for (let bit = 7; bit >= 0; bit--)
            read = read * 2 + coder.bit(ALPHA + read, (value >>> (24 + bit)) & 1);
          alpha = read & 255;
        }
        color = (color | (alpha << 24)) >>> 0;
      }

      if (reading) icon[p] = color;
      if (shape) {
        table.set(slot, shapeColor, color);
        if (shapeColor)
          for (let channel = 0; channel < 3; channel++) {
            const shift = channel * 8;
            tint[channel]! += ((color >>> shift) & 255) * 16 - (tint[channel]! >> 5);
            shapeTint[channel]! += ((shapeColor >>> shift) & 255) * 16 - (shapeTint[channel]! >> 5);
          }
      }
    }
  }
}

const pick = (icons: readonly IconPixels[], index: number | null) =>
  index === null ? null : icons[index]!;

/** Pack layout: icon count, then per icon a prediction and three references, then the pixels. */
export function encodeIconPack(
  icons: readonly IconPixels[],
  references: readonly IconReferences[],
  size: number,
): Uint8Array {
  if (icons.length > 254) throw new Error('An icon pack holds at most 254 icons');
  const contexts = new Contexts(CONTEXTS);
  const trial = new Contexts(CONTEXTS);
  const model = new IconModel(size);
  const writer = new BitWriter(contexts);
  const header = new Uint8Array(1 + icons.length * 4);
  header[0] = icons.length;
  icons.forEach((icon, index) => {
    const { same, other, shape } = references[index]!;
    const sources = [pick(icons, same), pick(icons, other), pick(icons, shape)] as const;
    let best = Prediction.Neighbors;
    let least = Infinity;
    for (let prediction = 0; prediction < PREDICTIONS; prediction++) {
      if (prediction === Prediction.SameDifference && !sources[0]) continue;
      if (
        (prediction === Prediction.Tint || prediction === Prediction.ShapeDifference) &&
        !sources[2]
      )
        continue;
      trial.fast.set(contexts.fast);
      trial.slow.set(contexts.slow);
      const counter = new BitCounter(trial);
      model.code(counter, false, icon, prediction, ...sources);
      if (counter.bits < least) {
        least = counter.bits;
        best = prediction;
      }
    }
    model.code(writer, false, icon, best, ...sources);
    header.set([best, (same ?? -1) + 1, (other ?? -1) + 1, (shape ?? -1) + 1], 1 + index * 4);
  });
  const pixels = writer.finish();
  const pack = new Uint8Array(header.length + pixels.length);
  pack.set(header);
  pack.set(pixels, header.length);
  return pack;
}

export function decodeIconPack(pack: Uint8Array, size: number): IconPixels[] {
  const count = pack[0]!;
  const reader = new BitReader(new Contexts(CONTEXTS), pack.subarray(1 + count * 4));
  const model = new IconModel(size);
  const icons: IconPixels[] = [];
  for (let index = 0; index < count; index++) {
    const [prediction, same, other, shape] = pack.subarray(1 + index * 4, 5 + index * 4);
    const icon = new Uint32Array(size * size);
    const source = (number: number) => {
      if (number > index) throw new Error('Damaged icon pack');
      return number ? icons[number - 1]! : null;
    };
    model.code(reader, true, icon, prediction!, source(same!), source(other!), source(shape!));
    icons.push(icon);
  }
  return icons;
}

/** Finds the earlier icons that describe each icon best. */
export function chooseIconReferences(icons: readonly IconPixels[]): IconReferences[] {
  return icons.map((icon, index) => {
    const visible: number[] = [];
    icon.forEach((color, pixel) => color && visible.push(pixel));
    const step = visible.length > 900 ? 5 : visible.length > 300 ? 3 : 1;
    const sample = visible.filter((_, position) => position % step === 0);
    const bestOf = (score: (candidate: IconPixels) => number, least: number) => {
      let best: number | null = null;
      let highest = least;
      for (let candidate = index - 1; candidate >= 0; candidate--) {
        const value = score(icons[candidate]!);
        if (value > highest) {
          highest = value;
          best = candidate;
        }
      }
      return best;
    };
    const same = bestOf((candidate) => {
      let equal = 0;
      for (const p of sample) if (candidate[p] === icon[p]) equal++;
      return equal;
    }, 0);
    const first = same === null ? null : icons[same]!;
    const other =
      first &&
      bestOf((candidate) => {
        let equal = 0;
        for (const p of sample) if (candidate[p] === icon[p] && first[p] !== icon[p]) equal++;
        return equal;
      }, 0);
    const shape = bestOf((candidate) => {
      let equal = 0;
      for (let k = 1; k < sample.length; k++) {
        const p = sample[k]!;
        const near = sample[k - 1]!;
        const far = sample[Math.floor(k * 0.6)]!;
        if ((candidate[p] === candidate[near]) === (icon[p] === icon[near])) equal++;
        if ((candidate[p] === candidate[far]) === (icon[p] === icon[far])) equal++;
      }
      return equal;
    }, -1);
    return { same, other, shape };
  });
}
