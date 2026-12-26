import {
  CORNER_NUMBERS,
  DIRECTION_STEPS,
  numbersOf,
  POSE_NUMBERS,
  TEXEL_STEPS,
  TURN_STEPS,
  type MobModel,
  type MobMoves,
} from './mobFormat';

type Look = readonly [turn: number, tilt: number];

/** Numbers per corner: its place in blocks, and the direction that the light goes by. */
export const FIGURE_NUMBERS = 6;
const NUMBERS = FIGURE_NUMBERS;
/** GuiInventory turns a head at most this far, and horses turn their necks at most by `NECK`. */
const FARTHEST = Math.PI ** 2 / 18;
const NECK = Math.PI / 9;
const sides = [-FARTHEST, 0, FARTHEST];

/** Where a mob was recorded looking to, besides straight ahead. */
export const LOOKS: readonly Look[] = sides
  .flatMap((tilt) => sides.map((turn): Look => [turn, tilt]))
  .filter(([turn, tilt]) => turn || tilt);
export const NECK_LOOKS: readonly Look[] = sides.flatMap((tilt): Look[] => [
  [-NECK, tilt],
  [NECK, tilt],
]);

/**
 * How much of what is at both ends and in the middle there is at an angle. Whatever turns around an
 * axis moves by the sine and cosine of the angle, which three places describe exactly.
 */
function shares(angle: number, end: number): Array<[angle: number, share: number]> {
  const bend = (1 - Math.cos(angle)) / (1 - Math.cos(end));
  const lean = Math.sin(angle) / Math.sin(end);
  return [
    [-end, (bend - lean) / 2],
    [0, 1 - bend],
    [end, (bend + lean) / 2],
  ];
}

/** The same with a stop at `NECK`. */
function unevenShares(angle: number): Array<[angle: number, share: number]> {
  const [size, side] = [Math.abs(angle), Math.sign(angle)];
  if (size <= NECK) return shares(angle, NECK);
  const far = (Math.sin(size) - Math.sin(NECK)) / (Math.sin(FARTHEST) - Math.sin(NECK));
  return [
    [side * NECK, 1 - far],
    [side * FARTHEST, far],
  ];
}

/** The share of each recorded pose in how a mob looks. The rest is the mob looking ahead. */
export function poseShares([turn, tilt]: Look, uneven = false): number[] {
  const found = (uneven ? [...LOOKS, ...NECK_LOOKS] : LOOKS).map(() => 0);
  const index = (look: Look) =>
    [...LOOKS, ...NECK_LOOKS].findIndex((other) => other[0] === look[0] && other[1] === look[1]);
  for (const [up, row] of shares(tilt, FARTHEST))
    for (const [side, column] of uneven ? unevenShares(turn) : shares(turn, FARTHEST)) {
      const at = index([side, up]);
      if (at >= 0) found[at] = row * column;
    }
  return found;
}

/** A model as both ways of drawing need it. */
export interface MobFigure {
  /** Two numbers per corner: its place in the texture, in texels. */
  texels: Float32Array<ArrayBuffer>;
  /** Four bytes per corner: red, green, blue and opacity before the light. */
  colors: Uint8Array<ArrayBuffer>;
  /** Parts of it move when it looks around. */
  moves: boolean;
  /** All corners when the mob looks somewhere, or ahead. */
  pose: (look?: Look) => Float32Array<ArrayBuffer>;
}

/** The direction that a quad faces. The last two corners of a triangle are the same. */
function facing(corners: Float32Array, first: number): [number, number, number] {
  const edge = (corner: number, axis: number) =>
    corners[first + corner * NUMBERS + axis]! - corners[first + axis]!;
  const cross = (one: number, two: number): [number, number, number] => [
    edge(one, 1) * edge(two, 2) - edge(one, 2) * edge(two, 1),
    edge(one, 2) * edge(two, 0) - edge(one, 0) * edge(two, 2),
    edge(one, 0) * edge(two, 1) - edge(one, 1) * edge(two, 0),
  ];
  const [near, far] = [cross(1, 2), cross(2, 3)];
  const normal = near.map((value, axis) => value + far[axis]!) as typeof near;
  const length = Math.hypot(...normal) || 1;
  return [normal[0] / length, normal[1] / length, normal[2] / length];
}

/** The numbers of each part when the mob looks somewhere: a turn and a way in every row. */
function partMoves({ poses, uneven }: MobMoves, step: number) {
  const numbers = numbersOf(poses);
  const size = (LOOKS.length + (uneven ? NECK_LOOKS.length : 0)) * POSE_NUMBERS;
  return (look: Look): number[][] => {
    const parts = poseShares(look, uneven);
    const ahead = 1 - parts.reduce((sum, share) => sum + share, 0);
    return Array.from({ length: numbers.length / size }, (_, part) =>
      Array.from({ length: POSE_NUMBERS }, (_, number) => {
        const recorded = parts.reduce(
          (sum, share, pose) => sum + share * numbers[part * size + pose * POSE_NUMBERS + number]!,
          0,
        );
        const own = number % 5 === 0 ? ahead : 0;
        return own + recorded * (number % 4 === 3 ? step : 1 / TURN_STEPS);
      }),
    );
  };
}

/** Takes a direction along with a part, also when the part is stretched. */
function turnedDirection(m: number[], [x, y, z]: [number, number, number]) {
  const minor = (a: number, b: number, c: number, d: number) => m[a]! * m[d]! - m[b]! * m[c]!;
  const rows = [
    [minor(5, 6, 9, 10), -minor(4, 6, 8, 10), minor(4, 5, 8, 9)],
    [-minor(1, 2, 9, 10), minor(0, 2, 8, 10), -minor(0, 1, 8, 9)],
    [minor(1, 2, 5, 6), -minor(0, 2, 4, 6), minor(0, 1, 4, 5)],
  ];
  const size = [0, 1, 2].reduce((sum, axis) => sum + m[axis]! * rows[0]![axis]!, 0) || 1;
  return rows.map(([a, b, c]) => (a! * x + b! * y + c! * z) / size);
}

export function figureOf(model: MobModel): MobFigure {
  const { step, normals, moves } = model;
  const numbers = numbersOf(model.corners);
  const count = numbers.length / CORNER_NUMBERS;
  const rest = new Float32Array(count * NUMBERS);
  const texels = new Float32Array(count * 2);
  const colors = new Uint8Array(count * 4);
  for (let corner = 0; corner < count; corner++) {
    for (let axis = 0; axis < 3; axis++)
      rest[corner * NUMBERS + axis] = numbers[axis * count + corner]! * step;
    for (let axis = 0; axis < 2; axis++)
      texels[corner * 2 + axis] = numbers[(3 + axis) * count + corner]! / TEXEL_STEPS;
    for (let channel = 0; channel < 4; channel++)
      colors[corner * 4 + channel] = model.colors[channel * count + corner]!;
  }
  const face = (corners: Float32Array, first: number) => {
    const normal = facing(corners, first * NUMBERS);
    for (let corner = first; corner < first + 4; corner++)
      corners.set(normal, corner * NUMBERS + 3);
  };
  for (let corner = 0; corner < count; corner++)
    if (normals)
      for (let axis = 0; axis < 3; axis++)
        rest[corner * NUMBERS + 3 + axis] = normals[axis * count + corner]! / DIRECTION_STEPS - 2;
    else if (corner % 4 === 0) face(rest, corner);
  if (!moves) return { texels, colors, moves: false, pose: () => rest };

  const movesAt = partMoves(moves, step);
  const pose = (look: Look = [0, 0]) => {
    const posed = rest.slice();
    const parts = movesAt(look);
    for (let corner = 0; corner < count; corner++) {
      const part = parts[moves.parts[Math.floor(corner / 4)]! - 1];
      if (!part) continue;
      const at = corner * NUMBERS;
      const own = [...rest.subarray(at, at + NUMBERS)];
      for (let row = 0; row < 3; row++)
        posed[at + row] =
          part[row * 4]! * own[0]! +
          part[row * 4 + 1]! * own[1]! +
          part[row * 4 + 2]! * own[2]! +
          part[row * 4 + 3]!;
      if (normals) posed.set(turnedDirection(part, [own[3]!, own[4]!, own[5]!]), at + 3);
      else if (corner % 4 === 3) face(posed, corner - 3);
    }
    return posed;
  };
  return { texels, colors, moves: true, pose };
}
