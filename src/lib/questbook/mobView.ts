import type { MobBody } from './mobFormat';

/** Height of PanelEntityPreview in GUI pixels. */
export const AREA_HEIGHT = 64;
/** How far in front of the page the mob stands, and how far the game can see. */
const AREA_DEPTH = 64;
const SIGHT = 1000;

/** PanelTaskHunt turns a mob once in this time. */
const TURN_MILLISECONDS = 30_000;
/** How PanelEntityPreview shows a mob that doesn't turn. */
export const STILL_YAW = -30;

export const yawAt = (milliseconds: number) =>
  ((milliseconds % TURN_MILLISECONDS) / TURN_MILLISECONDS) * 360;

/** Where PanelEntityPreview puts the feet of a mob, and how many GUI pixels a block gets. */
export function placement(
  { width, height, half }: Pick<MobBody, 'width' | 'height' | 'half'>,
  areaWidth: number,
): { x: number; y: number; scale: number } {
  const fitting = Math.min(AREA_HEIGHT / 2 / height, areaWidth / 2 / width) * (half ? 0.5 : 1);
  return {
    x: Math.floor(areaWidth / 2),
    y: AREA_HEIGHT / 2 + Math.ceil((height * fitting) / 2),
    // RenderUtils.RenderEntity takes a whole number.
    scale: Math.floor(fitting),
  };
}

/** Takes a place in the mob to the screen, column by column as WebGL has it. */
export function mobMatrix(body: MobBody, areaWidth: number, yaw: number): Float32Array {
  const { x, y, scale } = placement(body, areaWidth);
  const turn = (yaw * Math.PI) / 180;
  const tilt = (body.pitch * Math.PI) / 180;
  const [st, ct, sp, cp] = [Math.sin(turn), Math.cos(turn), Math.sin(tilt), Math.cos(tilt)];
  // glRotatef(pitch, 1, 0, 0) after glRotatef(yaw, 0, 1, 0)
  const rows = [
    [ct, 0, st],
    [sp * st, cp, -sp * ct],
    [-cp * st, sp, cp * ct],
  ] as const;
  const across = (2 * scale) / areaWidth;
  const up = (2 * scale) / AREA_HEIGHT;
  const near = -scale / SIGHT;
  return Float32Array.from([
    ...[0, 1, 2].flatMap((column) => [
      rows[0][column]! * across,
      rows[1][column]! * up,
      rows[2][column]! * near,
      0,
    ]),
    (2 * x) / areaWidth - 1,
    1 - (2 * y) / AREA_HEIGHT,
    -AREA_DEPTH / SIGHT,
    1,
  ]);
}
