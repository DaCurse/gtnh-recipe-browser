/** Mobs as the exporter recorded them from the quest book and Mob Info. */

/** How the quest book shows a mob. */
export interface QuestBody {
  /** The size of its hitbox in blocks, which decides how large it is shown. */
  width: number;
  height: number;
  /** Degrees it is tilted forward. */
  pitch: number;
  /** It is shown at half the size. */
  half?: true;
  /** The dataset part with its model. */
  part: string;
}

/** How Mob Info shows a mob. */
export interface InfoMob {
  /** The size of its picture, and its lowest point, as the game measures them: in GUI pixels. */
  width: number;
  height: number;
  bottom: number;
  /**
   * The dataset parts with its models. The game changes between them at random every second. Some
   * mobs have none, because the game shows an empty box.
   */
  parts: string[];
}

/** Quads drawn with the same texture and settings. Numbers without a name are OpenGL's. */
export interface MobDraw {
  quads: number;
  /** The lights shine on it. */
  lit?: true;
  /** Its place in the list of textures. Quads without one have only their color. */
  texture?: number;
  /** The texture goes on beyond its edges. */
  repeats?: true;
  /** Texels blend into each other. */
  smooth?: true;
  /** Factors for the color of the quad and for what is behind it. */
  blend?: [source: number, target: number];
  /** The constant opacity that some blending goes by. */
  strength?: number;
  /** Texels are left out unless their opacity passes. */
  alpha?: [test: number, limit: number];
  depth?: [test: number, writes: number];
  /** Sides that are left out, and the direction around the corners of a front. */
  cull?: [sides: number, front: number];
}

export interface MobTexture {
  width: number;
  height: number;
  /** Red, green, blue and opacity of each texel, row by row. */
  pixels: number[];
}

export interface MobModel {
  textures: MobTexture[];
  /** In the order in which the game draws them. */
  draws: MobDraw[];
  /** Blocks per step of a place. The mob stands on 0 and looks along z. */
  step: number;
  /**
   * 16-bit numbers for all corners: every x, then every y, z, u and v. Their lower bytes come
   * first, then the upper ones. Texture places count in sixteenths of a texel.
   */
  corners: number[];
  /** The colors of all corners, before the light: every red, then every green, blue and opacity. */
  colors: number[];
  /**
   * The directions that the light goes by: every x, then every y and z, from -2 as 0 to 2 as 254.
   * Without them, each quad faces the way it lies.
   */
  normals?: number[];
  moves?: MobMoves;
}

/** Parts of a mob that move when it looks to the side, up or down. Each one keeps its shape. */
export interface MobMoves {
  /** The part that each quad belongs to, counted from 1. 0 stands still. */
  parts: number[];
  /**
   * 16-bit numbers as in `corners`: for every part and pose, the rows of the turn and the way it
   * goes. The poses are those of `LOOKS`.
   */
  poses: number[];
  /** It also has the poses of `NECK_LOOKS`, because it doesn't turn evenly. */
  uneven?: true;
}

/** Numbers in `poses` for each part and pose: three of a turn and one of a way, three times. */
export const POSE_NUMBERS = 12;
/** Steps of a turn from 0 to 1. */
export const TURN_STEPS = 0x2000;

export const TEXEL_STEPS = 16;
/** Steps from 0 to 1 in `normals`. */
export const DIRECTION_STEPS = 63.5;
/** Numbers in `corners` for each corner. */
export const CORNER_NUMBERS = 5;

/** Turns lower and upper bytes into 16-bit numbers. */
export function numbersOf(bytes: readonly number[]): Int16Array {
  const count = bytes.length / 2;
  return Int16Array.from({ length: count }, (_, at) => bytes[at]! | (bytes[count + at]! << 8));
}
