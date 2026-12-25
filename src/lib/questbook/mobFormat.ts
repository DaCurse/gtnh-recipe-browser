/** The mobs that quests ask for, as the exporter recorded them from the quest book. */

export const QUEST_MOBS_PART = 'quest-mobs';

/** A mob that a task shows. */
export interface QuestMobTask {
  type: 'hunt' | 'meeting';
  /** The name the game registers the mob under. */
  name: string;
  /** NBT that the mob must have. */
  conditions?: string;
  /** Its place in the list of mobs. */
  mob: number;
}

export interface QuestMob {
  /** What the task calls it. */
  title: string;
  /** Missing if the game has no such mob, so that the task only has its text. */
  body?: MobBody;
}

export interface MobBody {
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

export interface QuestMobIndex {
  tasks: QuestMobTask[];
  mobs: QuestMob[];
}

/** Quads drawn with the same texture and settings. Numbers without a name are OpenGL's. */
export interface MobDraw {
  quads: number;
  /** Its place in the list of textures. Quads without one have only their color. */
  texture?: number;
  /** The texture goes on beyond its edges. */
  repeats?: true;
  /** Texels blend into each other. */
  smooth?: true;
  /** Factors for the color of the quad and for what is behind it. */
  blend?: [source: number, target: number];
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
  /** The lit colors of all corners: every red, then every green, blue and opacity. */
  colors: number[];
}

export const TEXEL_STEPS = 16;
/** Numbers in `corners` for each corner. */
export const CORNER_NUMBERS = 5;

/** `corners` as one number after another. */
export function cornerNumbers({ corners }: Pick<MobModel, 'corners'>): Int16Array {
  const count = corners.length / 2;
  return Int16Array.from(
    { length: count },
    (_, index) => corners[index]! | (corners[count + index]! << 8),
  );
}
