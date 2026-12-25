/** Finds the parts of a mob that move when it looks around: its head, and what is on it. */
import { LOOKS, NECK_LOOKS, poseShares } from '../../src/lib/mobs/mobFigure';
import { POSE_NUMBERS, TURN_STEPS, type MobMoves } from '../../src/lib/mobs/mobFormat';

type Vector = ArrayLike<number>;
/** Where a mob looks to: how far to the left and down, in radians. */
export type Look = readonly [turn: number, tilt: number];
/** The places of a corner in all poses. */
export type Moved = Vector[];

/** Blocks that a corner may be off, for mobs of up to four blocks. */
const SAME_PLACE = 0.008;
/** The same between recorded poses, where nothing says what the mob does. */
const NEAR_PLACE = 0.02;
const FLAT = 1e-7;
const LIMIT = 0x7fff;

const minus = (one: Vector, two: Vector) => [0, 1, 2].map((axis) => one[axis]! - two[axis]!);
const cross = (one: Vector, two: Vector) =>
  [
    [1, 2],
    [2, 0],
    [0, 1],
  ].map(([a, b]) => one[a!]! * two[b!]! - one[b!]! * two[a!]!);
const length = (vector: Vector) => Math.hypot(vector[0]!, vector[1]!, vector[2]!);
const unit = (vector: number[]) => vector.map((value) => value / length(vector));

/** Three directions that turn with a quad. */
function frame(quad: Vector[]): number[][] {
  const across = minus(quad[2]!, quad[0]!);
  const out = unit(cross(across, minus(quad[3]!, quad[1]!)));
  return [unit(across), out, cross(unit(across), out)];
}

/** Rows of the turn, each followed by the way, that take a quad from one place to another. */
function moveOf(from: Vector[], to: Vector[]): number[] {
  const [before, after] = [frame(from), frame(to)];
  const middle = (quad: Vector[], axis: number) =>
    quad.reduce((sum, corner) => sum + corner[axis]!, 0) / quad.length;
  return [0, 1, 2].flatMap((row) => {
    const turn = [0, 1, 2].map((column) =>
      before.reduce((sum, axis, index) => sum + after[index]![row]! * axis[column]!, 0),
    );
    const way =
      middle(to, row) - turn.reduce((sum, value, axis) => sum + value * middle(from, axis), 0);
    return [...turn, way];
  });
}

const placed = (move: number[], place: Vector) =>
  [0, 4, 8].map(
    (row) =>
      move[row]! * place[0]! +
      move[row + 1]! * place[1]! +
      move[row + 2]! * place[2]! +
      move[row + 3]!,
  );

/** The row of a turn and way that fits four or more places best, or nothing if they lie flat. */
function stretchOf(from: Vector[], to: Vector[]): number[] | undefined {
  const rows = from.map((place) => [place[0]!, place[1]!, place[2]!, 1]);
  // The normal equations, with the three targets at the end of each row.
  const table = [0, 1, 2, 3].map((row) => [
    ...[0, 1, 2, 3].map((column) => rows.reduce((sum, at) => sum + at[row]! * at[column]!, 0)),
    ...[0, 1, 2].map((axis) => rows.reduce((sum, at, n) => sum + at[row]! * to[n]![axis]!, 0)),
  ]);
  for (let pivot = 0; pivot < 4; pivot++) {
    const best = table
      .slice(pivot)
      .reduce((one, two) => (Math.abs(two[pivot]!) > Math.abs(one[pivot]!) ? two : one));
    if (Math.abs(best[pivot]!) < FLAT) return undefined;
    table[table.indexOf(best)] = table[pivot]!;
    table[pivot] = best.map((value) => value / best[pivot]!);
    for (let row = 0; row < 4; row++) {
      if (row === pivot) continue;
      const factor = table[row]![pivot]!;
      table[row] = table[row]!.map((value, at) => value - factor * table[pivot]![at]!);
    }
  }
  return [4, 5, 6].flatMap((axis) => table.map((row) => row[axis]!));
}

/** What a mob does between the recorded poses, from the poses themselves. */
const between = (part: number[][], look: Look, uneven: boolean) => {
  const shares = poseShares(look, uneven);
  const ahead = 1 - shares.reduce((sum, share) => sum + share, 0);
  return Array.from(
    { length: POSE_NUMBERS },
    (_, number) =>
      (number % 5 === 0 ? ahead : 0) +
      shares.reduce((sum, share, pose) => sum + share * part[pose]![number]!, 0),
  );
};

/**
 * Every four corners are a quad. `looks` says where the mob looks in each pose: `LOOKS`,
 * `NECK_LOOKS`, and then places in between to check. Fails if the app would show those differently.
 */
export function findMoves(
  corners: Array<{ rest: Vector; moved?: Moved }>,
  looks: readonly Look[],
  step: number,
): MobMoves | undefined {
  const quads = Array.from({ length: corners.length / 4 }, (_, index) => {
    const own = corners.slice(index * 4, index * 4 + 4);
    const rest = own.map((corner) => corner.rest);
    const size = length(cross(minus(rest[2]!, rest[0]!), minus(rest[3]!, rest[1]!)));
    const poses = looks.map((_, pose) => own.map(({ moved, rest }) => moved?.[pose] ?? rest));
    return { index, size, rest, poses, moves: own.some(({ moved }) => moved) };
  });
  type Quad = (typeof quads)[number];
  const moving = quads.filter(({ moves }) => moves).sort((one, two) => two.size - one.size);
  if (!moving.length) return undefined;

  const reaches = (move: number[], { rest, poses }: Quad, pose: number, exact = SAME_PLACE) =>
    poses[pose]!.every((place, corner) => {
      const limit = exact * Math.max(1, length(rest[corner]!) / 4);
      return length(minus(placed(move, rest[corner]!), place)) <= limit;
    });
  const fits = (part: number[][], quad: Quad) =>
    looks.every((_, pose) => reaches(part[pose]!, quad, pose));
  /** Some heads are stretched, and a flat quad doesn't say how. Another one of its box does. */
  const stretched = (quad: Quad): number[][] | undefined => {
    for (const other of moving) {
      const part: number[][] = [];
      for (const [pose, places] of quad.poses.entries()) {
        const from = [...quad.rest, ...other.rest];
        const move = stretchOf(from, [...places, ...other.poses[pose]!]);
        if (!move || !reaches(move, quad, pose) || !reaches(move, other, pose)) break;
        part.push(move);
      }
      if (part.length === looks.length) return part;
    }
    return undefined;
  };

  const known: number[][][] = [];
  const parts = quads.map(() => 0);
  for (const quad of moving) {
    let part = known.findIndex((moves) => fits(moves, quad));
    if (part < 0) {
      const rigid = quad.poses.map((places) => moveOf(quad.rest, places));
      const found = fits(rigid, quad) ? rigid : stretched(quad);
      if (!found) throw new Error('A part changes its shape when the mob looks around');
      part = known.push(found) - 1;
    }
    parts[quad.index] = part + 1;
  }

  const recorded = LOOKS.length + NECK_LOOKS.length;
  const follows = (uneven: boolean, first: number, last: number) =>
    looks.slice(first, last).every((look, at) => {
      const moves = known.map((part) => between(part, look, uneven));
      return moving.every((quad) =>
        reaches(moves[parts[quad.index]! - 1]!, quad, first + at, NEAR_PLACE),
      );
    });
  const uneven = !follows(false, LOOKS.length, recorded);
  if (!follows(uneven, recorded, looks.length))
    throw new Error('It looks around in another way than the app');

  const numbers = known.flatMap((part) =>
    part.slice(0, uneven ? recorded : LOOKS.length).flatMap((move) =>
      move.map((value, at) => {
        const number = Math.round(at % 4 === 3 ? value / step : value * TURN_STEPS);
        if (Math.abs(number) > LIMIT) throw new Error(`A part moves out of reach: ${value}`);
        return number;
      }),
    ),
  );
  return {
    parts,
    poses: [
      ...numbers.map((value) => value & 0xff),
      ...numbers.map((value) => (value >> 8) & 0xff),
    ],
    ...(uneven ? { uneven: true as const } : {}),
  };
}
