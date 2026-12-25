/** Turns the recording of one mob into the model that the app draws. */
import { isDeepStrictEqual } from 'node:util';
import { inflateSync } from 'node:zlib';
import { figureOf } from '../../src/lib/mobs/mobFigure';
import {
  CORNER_NUMBERS,
  DIRECTION_STEPS,
  numbersOf,
  TEXEL_STEPS,
  type MobDraw,
  type MobModel,
  type MobTexture,
} from '../../src/lib/mobs/mobFormat';
import { findMoves, type Look, type Moved } from './mobMoves';

/** What `MobRecording.java` writes. Numbers are OpenGL's. */
interface RawDraw {
  /** What the game's drawing program does that this format has no place for. */
  others: string[];
  corners: number;
  blend: [number, number] | null;
  alpha: [number, number] | null;
  depth: [number, number] | null;
  cull: [number, number] | null;
  /** All colors are drawn. */
  colors: boolean;
  /** The constant opacity that some blending goes by. */
  strength?: number;
  lit?: boolean;
  /** How a texture is put on the color. */
  mode?: number;
  filter?: number;
  wrap?: [number, number];
  texture: number | null;
  repeats?: boolean;
  values: string;
}

export interface RawModel {
  textures?: Array<{ width: number; height: number; pixels: string }>;
  draws?: RawDraw[];
  /** The corners of each draw that move with the mouse, and their places in each pose. */
  moves?: Array<{ corners: string; places: string }>;
}

const MODULATE = 0x2100;
const NEAREST = 0x2600;
const LINEAR = 0x2601;
/**
 * See-through, by its own or a constant opacity, and light that is added: as it is, by opacity or by
 * its own color.
 */
const BLENDS = new Set(['770,771', '1,771', '32771,32772', '1,1', '770,1', '768,1']);
const LIMIT = 0x7fff;
/** Place, texture place, color without light, and direction. */
const VALUES = 12;
const COLOR = 5;
const NORMAL = 9;
/** How much a corner may face another way than its quad, before directions are stored. */
const SAME_DIRECTION = 0.03;
/** Square blocks. */
const NO_AREA = 1e-8;
const FINEST_STEP = 1 / 2048;

const inflate = (packed: string) => new Uint8Array(inflateSync(Buffer.from(packed, 'base64')));

/** Fails for anything the app would draw differently from the game. */
function check(draw: RawDraw): void {
  const problems = [
    ...draw.others.map((name) => `it needs ${name}`),
    ...(draw.corners === 3 ? [] : [`its shapes have ${draw.corners} corners`]),
    ...(!draw.blend || BLENDS.has(draw.blend.join()) ? [] : [`blending ${draw.blend.join()}`]),
    ...(draw.colors ? [] : ['it leaves out colors']),
    ...(draw.texture === null || draw.mode === MODULATE ? [] : [`texture mode ${draw.mode}`]),
    ...(draw.texture === null || draw.filter === NEAREST || draw.filter === LINEAR
      ? []
      : [`texture filter ${draw.filter}`]),
  ];
  if (problems.length) throw new Error(`The app cannot draw this: ${problems.join(', ')}`);
}

/**
 * Two triangles that Angelica made of a quad become a quad again. A single one ends in a point.
 * Those without a size, which no one sees, are left out.
 */
function quadsOf(values: Float32Array): number[] {
  const corners: number[] = [];
  const same = (left: number, right: number) => {
    for (let at = 0; at < VALUES; at++)
      if (values[left * VALUES + at] !== values[right * VALUES + at]) return false;
    return true;
  };
  const place = (corner: number) => values.subarray(corner * VALUES, corner * VALUES + 3);
  const add = (...quad: [number, number, number, number]) => {
    const [a, b, c, d] = quad.map(place) as [
      Float32Array,
      Float32Array,
      Float32Array,
      Float32Array,
    ];
    if (areaOf(a, b, d) + areaOf(b, c, d) > NO_AREA) corners.push(...quad);
  };
  const count = values.length / VALUES;
  for (let first = 0; first < count; first += 3) {
    const next = first + 3;
    if (next < count && same(first + 1, next) && same(first + 2, next + 2)) {
      add(first, first + 1, next + 1, first + 2);
      first = next;
    } else add(first, first + 1, first + 2, first + 2);
  }
  return corners;
}

function movedCorners(row?: { corners: string; places: string }): Map<number, Moved> {
  if (!row) return new Map();
  const corners = new Int32Array(inflate(row.corners).buffer);
  const places = new Float32Array(inflate(row.places).buffer);
  const poses = corners.length ? places.length / 3 / corners.length : 0;
  return new Map(
    [...corners].map((corner, index) => [
      corner,
      Array.from({ length: poses }, (_, pose) => {
        const at = (pose * corners.length + index) * 3;
        return places.subarray(at, at + 3);
      }),
    ]),
  );
}

/** The directions of all corners, unless every quad faces the way it lies. */
function normalsOf(model: MobModel, recorded: Float32Array[]): number[] | undefined {
  const figure = figureOf(model).pose();
  const lit = model.draws.flatMap(({ quads, lit }) =>
    Array.from({ length: quads * 4 }, () => lit === true),
  );
  const same = recorded.every(
    (normal, corner) =>
      !lit[corner] ||
      normal.every(
        (value, axis) => Math.abs(value - figure[corner * 6 + 3 + axis]!) <= SAME_DIRECTION,
      ),
  );
  if (same) return undefined;
  const byte = (value: number) =>
    Math.round((Math.max(-2, Math.min(2, value)) + 2) * DIRECTION_STEPS);
  return [0, 1, 2].flatMap((axis) => recorded.map((normal) => byte(normal[axis]!)));
}

/** The size of a triangle in square blocks. */
function areaOf(a: Float32Array, b: Float32Array, c: Float32Array): number {
  const [one, two] = [b, c].map((corner) => corner.map((value, axis) => value - a[axis]!));
  const side = (x: number, y: number) => one![x]! * two![y]! - one![y]! * two![x]!;
  return Math.hypot(side(1, 2), side(2, 0), side(0, 1)) / 2;
}

const settings = (draw: MobDraw) => JSON.stringify({ ...draw, quads: 0 });

/** `looks` says where a mob looks to in each of the recorded poses. */
export function packModel(mob: RawModel, looks: readonly Look[] = []): MobModel {
  const textures: MobTexture[] = [];
  const numbers = (mob.textures ?? []).map(({ width, height, pixels }) => {
    const texture = { width, height, pixels: [...inflate(pixels)] };
    if (texture.pixels.length !== width * height * 4)
      throw new Error('A texture has another size than it says');
    const known = textures.findIndex(
      (other) => other.width === width && isDeepStrictEqual(other.pixels, texture.pixels),
    );
    return known < 0 ? textures.push(texture) - 1 : known;
  });
  const draws: MobDraw[] = [];
  const corners: Array<{ values: Float32Array; at: number; moved?: Moved }> = [];
  let reach = 0;
  for (const [number, raw] of (mob.draws ?? []).entries()) {
    check(raw);
    const values = new Float32Array(inflate(raw.values).buffer);
    const quads = quadsOf(values);
    const moved = movedCorners(mob.moves?.[number]);
    const draw: MobDraw = {
      quads: quads.length / 4,
      ...(raw.lit ? { lit: true } : {}),
      ...(raw.texture === null ? {} : { texture: numbers[raw.texture]! }),
      ...(raw.repeats ? { repeats: true } : {}),
      ...(raw.filter === LINEAR ? { smooth: true } : {}),
      ...(raw.blend ? { blend: raw.blend } : {}),
      ...(raw.strength === undefined ? {} : { strength: raw.strength }),
      ...(raw.alpha ? { alpha: raw.alpha } : {}),
      ...(raw.depth ? { depth: raw.depth } : {}),
      ...(raw.cull ? { cull: raw.cull } : {}),
    };
    if (!draw.quads) continue;
    const last = draws.at(-1);
    if (last && settings(last) === settings(draw)) last.quads += draw.quads;
    else draws.push(draw);
    for (const corner of quads) {
      const at = corner * VALUES;
      corners.push({ values, at, moved: moved.get(corner) });
      for (let axis = 0; axis < 3; axis++) reach = Math.max(reach, Math.abs(values[at + axis]!));
    }
  }
  let step = FINEST_STEP;
  while (reach / step > LIMIT) step *= 2;
  const count = corners.length;
  const places = new Uint8Array(count * CORNER_NUMBERS * 2);
  const colors = new Uint8Array(count * 4);
  corners.forEach(({ values, at }, corner) => {
    for (let kind = 0; kind < CORNER_NUMBERS; kind++) {
      const value = values[at + kind]!;
      const number = Math.round(kind < 3 ? value / step : value * TEXEL_STEPS);
      if (!Number.isFinite(value) || Math.abs(number) > LIMIT)
        throw new Error(`A corner is out of reach: ${value}`);
      const index = kind * count + corner;
      places[index] = number & 0xff;
      places[count * CORNER_NUMBERS + index] = (number >> 8) & 0xff;
    }
    for (let channel = 0; channel < 4; channel++)
      colors[channel * count + corner] = Math.round(
        Math.max(0, Math.min(1, values[at + COLOR + channel]!)) * 255,
      );
  });
  const model: MobModel = { textures, draws, step, corners: [...places], colors: [...colors] };
  const normals = normalsOf(
    model,
    corners.map(({ values, at }) => values.subarray(at + NORMAL, at + NORMAL + 3)),
  );
  if (normals) model.normals = normals;
  const moves = findMoves(
    corners.map(({ values, at, moved }) => ({ rest: values.subarray(at, at + 3), moved })),
    looks,
    step,
  );
  if (moves) model.moves = moves;
  return model;
}

/** How far apart numbers of the same mob may be when it is recorded twice. */
const SAME_NUMBER = 2;

const near = (one: Iterable<number>, two: ArrayLike<number>) => {
  let at = 0;
  for (const value of one) if (Math.abs(value - two[at++]!) > SAME_NUMBER) return false;
  return at === two.length;
};

/** Whether two models show the same mob at rest. */
export function sameMob(one: MobModel, two: MobModel): boolean {
  return (
    one.step === two.step &&
    one.corners.length === two.corners.length &&
    !one.normals === !two.normals &&
    isDeepStrictEqual(one.draws, two.draws) &&
    isDeepStrictEqual(one.textures, two.textures) &&
    near(one.colors, two.colors) &&
    near(one.normals ?? [], two.normals ?? []) &&
    near(numbersOf(one.corners), numbersOf(two.corners))
  );
}
