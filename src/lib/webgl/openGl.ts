/**
 * OpenGL's numbers. Recordings of the game have them, and not everything that reads those has a
 * graphics context to ask.
 */

/** Tests are 1 for less, 2 for equal and 4 for greater, added to this. */
export const NEVER = 0x200;
export const ALWAYS = NEVER + 7;

/** Factors for blending. */
export const ZERO = 0;
export const ONE = 1;
export const SRC_COLOR = 0x300;
export const ONE_MINUS_SRC_COLOR = 0x301;
export const SRC_ALPHA = 0x302;
export const ONE_MINUS_SRC_ALPHA = 0x303;
export const DST_COLOR = 0x306;
export const ONE_MINUS_DST_COLOR = 0x307;
export const CONSTANT_ALPHA = 0x8003;
export const ONE_MINUS_CONSTANT_ALPHA = 0x8004;

export const FRONT = 0x404;
export const FRONT_AND_BACK = 0x408;
export const COUNTERCLOCKWISE = 0x901;

/** The corners of the two triangles that the game's graphics card made of a quad. */
export const QUAD_TRIANGLES = [0, 1, 3, 1, 2, 3] as const;
