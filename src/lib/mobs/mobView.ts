import type { InfoMob, QuestBody } from './mobFormat';

type Vector = readonly [number, number, number];

/** How a mob is shown: where a place in it ends up, where its light comes from, how it moves. */
export interface MobView {
  /** Column by column, as WebGL has it. */
  matrix: Float32Array;
  /** Directions towards the two lights, from the mob. */
  lights: [Vector, Vector];
  /** How far the mob turns its head to the left and down, in radians. */
  look?: readonly [turn: number, tilt: number];
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const unit = (vector: Vector): Vector => {
  const length = Math.hypot(...vector);
  return [vector[0] / length, vector[1] / length, vector[2] / length];
};
/** glRotatef around x and around y. */
const tilted = ([x, y, z]: Vector, angle: number): Vector => [
  x,
  y * Math.cos(angle) - z * Math.sin(angle),
  y * Math.sin(angle) + z * Math.cos(angle),
];
const turned = ([x, y, z]: Vector, angle: number): Vector => [
  x * Math.cos(angle) + z * Math.sin(angle),
  y,
  z * Math.cos(angle) - x * Math.sin(angle),
];

/** RenderHelper.enableStandardItemLighting: light from everywhere, and from each of two lights. */
export const AMBIENT = 0.4;
export const DIFFUSE = 0.6;
const LIGHTS: [Vector, Vector] = [unit([0.2, 1, -0.7]), unit([-0.2, 1, 0.7])];

interface Stand {
  /** Where the feet are in the area, in GUI pixels from its upper left corner. */
  x: number;
  y: number;
  /** GUI pixels per block. */
  scale: number;
  /** First turned around y, then tilted around x. */
  turn: number;
  tilt: number;
}

/** Large mobs reach far to the front and back. */
const SIGHT = 1000;

function viewMatrix({ x, y, scale, turn, tilt }: Stand, width: number, height: number) {
  const columns = (
    [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ] as Vector[]
  ).map((axis) => tilted(turned(axis, turn), tilt));
  const factors = [(2 * scale) / width, (2 * scale) / height, -scale / SIGHT];
  return Float32Array.from([
    ...columns.flatMap((column) => [...column.map((value, row) => value * factors[row]!), 0]),
    (2 * x) / width - 1,
    1 - (2 * y) / height,
    0,
    1,
  ]);
}

// ------------------------------------------------------------ the quest book

/** Height of PanelEntityPreview in GUI pixels. */
export const QUEST_HEIGHT = 64;
/** PanelTaskHunt turns a mob once in this time. */
const TURN_MILLISECONDS = 30_000;
/** How PanelEntityPreview shows a mob that doesn't turn. */
export const STILL_YAW = -30;

export const yawAt = (milliseconds: number) =>
  ((milliseconds % TURN_MILLISECONDS) / TURN_MILLISECONDS) * 360;

/** Where PanelEntityPreview puts the feet of a mob, and how many GUI pixels a block gets. */
export function questPlace(
  { width, height, half }: Pick<QuestBody, 'width' | 'height' | 'half'>,
  areaWidth: number,
): { x: number; y: number; scale: number } {
  const fitting = Math.min(QUEST_HEIGHT / 2 / height, areaWidth / 2 / width) * (half ? 0.5 : 1);
  return {
    x: Math.floor(areaWidth / 2),
    y: QUEST_HEIGHT / 2 + Math.ceil((height * fitting) / 2),
    // RenderUtils.RenderEntity takes a whole number.
    scale: Math.floor(fitting),
  };
}

/** PanelEntityPreview switches the light on after turning the mob, so it turns with it. */
export function questView(body: QuestBody, areaWidth: number, yaw: number): MobView {
  const stand = { ...questPlace(body, areaWidth), turn: radians(yaw), tilt: radians(body.pitch) };
  return { matrix: viewMatrix(stand, areaWidth, QUEST_HEIGHT), lights: LIGHTS };
}

// ------------------------------------------------------------ Mob Info

/** MobUtils.renderMobPreview: the box in the page, in GUI pixels. */
export const INFO_BOX = { left: 8, top: 8, width: 46, height: 52 };
const ANCHOR_X = 31;
const ANCHOR_Y = 50;
const FEET_Y = 54;
/** The mob looks straight ahead at a mouse this far above its anchor. */
const EYES = 25;
const MEASURE_SCALE = 20;
const FIT = { width: 38, height: 40 };
export const INFO_ZOOM = { min: 0.75, max: 1.5, step: 0.05 };
/** GuiInventory switches the light on after turning by this much. */
const INFO_LIGHT = radians(135);
/** GuiInventory turns a mob this many degrees per radian of the mouse. */
const TURN = 20;

/** Where a mob stands in the page, and how many GUI pixels a block gets. */
export function infoPlace(
  { width, height, bottom }: Pick<InfoMob, 'width' | 'height' | 'bottom'>,
  zoom = 1,
): { x: number; y: number; scale: number } {
  // The game counts with 32 bits, which decides where it rounds.
  const { fround } = Math;
  const fitting = Math.min(fround(FIT.height / height), fround(FIT.width / width));
  const steps = Math.round(fround(fround(MEASURE_SCALE * fitting) * fround(zoom)));
  const lower = ANCHOR_Y - bottom;
  return {
    x: ANCHOR_X,
    y: Math.trunc(FEET_Y + lower * (steps / MEASURE_SCALE)),
    scale: steps,
  };
}

/** How far the mouse is to the left of what the mob looks at, and above it, in GUI pixels. */
export const infoMouse = (x: number, y: number): [left: number, above: number] => [
  ANCHOR_X - x,
  ANCHOR_Y - EYES - y,
];

/** GuiInventory: how far a mob turns to the left and tilts down for a mouse at that place. */
export const infoLook = ([left, above]: readonly [number, number]): [
  turn: number,
  tilt: number,
] => [radians(Math.atan(left / 40) * TURN), radians(Math.atan(above / 40) * TURN)];

/** GuiInventory: the body turns to the mouse, the head twice as far, and both tilt. */
export function infoView(mob: InfoMob, mouse: [number, number], zoom = 1): MobView {
  const [turn, tilt] = infoLook(mouse);
  const { x, y, scale } = infoPlace(mob, zoom);
  const stand = { x: x - INFO_BOX.left, y: y - INFO_BOX.top, scale, turn: -turn, tilt: -tilt };
  return {
    matrix: viewMatrix(stand, INFO_BOX.width, INFO_BOX.height),
    lights: LIGHTS.map((light) =>
      turned(tilted(turned(light, INFO_LIGHT), tilt), turn),
    ) as MobView['lights'],
    look: [turn, tilt],
  };
}
