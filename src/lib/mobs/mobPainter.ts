import {
  ALWAYS,
  CONSTANT_ALPHA,
  COUNTERCLOCKWISE,
  DST_COLOR,
  FRONT,
  FRONT_AND_BACK,
  NEVER,
  ONE,
  ONE_MINUS_CONSTANT_ALPHA,
  ONE_MINUS_DST_COLOR,
  ONE_MINUS_SRC_ALPHA,
  ONE_MINUS_SRC_COLOR,
  QUAD_TRIANGLES,
  SRC_ALPHA,
  SRC_COLOR,
  ZERO,
} from '../webgl/openGl';
import { FIGURE_NUMBERS, figureOf, type MobFigure } from './mobFigure';
import type { MobDraw, MobModel, MobTexture } from './mobFormat';
import { AMBIENT, DIFFUSE, type MobView } from './mobView';

// Draws mobs without a graphics card, by the same rules as `mobRenderer.ts` and its shaders.
// docs/mobs.md lists what looks different.

const TRIANGLES = [QUAD_TRIANGLES.slice(0, 3), QUAD_TRIANGLES.slice(3)];
/** Per corner on the screen: place, depth, texture place, color and opacity. */
const NUMBERS = 9;
/** Sharper screens get larger pixels, because every one takes time. */
const MOST_ROWS = 200;

/** The area of the canvas that the mob fills, row by row from the top. */
export interface Painting {
  left: number;
  top: number;
  width: number;
  height: number;
  pixels: Uint8ClampedArray<ArrayBuffer>;
}

/** The tests have the order of OpenGL's numbers: never, less, equal, up to always. */
const passes = (test: number, value: number, limit: number) =>
  ((test & 1) !== 0 && value < limit) ||
  ((test & 2) !== 0 && value === limit) ||
  ((test & 4) !== 0 && value > limit);

/** How much of a color counts, by the factors of glBlendFunc. */
function share(factor: number, own: number, behind: number, alpha: number, strength: number) {
  switch (factor) {
    case ZERO:
      return 0;
    case SRC_COLOR:
      return own;
    case ONE_MINUS_SRC_COLOR:
      return 1 - own;
    case SRC_ALPHA:
      return alpha;
    case ONE_MINUS_SRC_ALPHA:
      return 1 - alpha;
    case DST_COLOR:
      return behind;
    case ONE_MINUS_DST_COLOR:
      return 1 - behind;
    case CONSTANT_ALPHA:
      return strength;
    case ONE_MINUS_CONSTANT_ALPHA:
      return 1 - strength;
    default:
      return 1;
  }
}

/** Where the corners end up on the screen, with their light. */
function cornersOnScreen(
  model: MobModel,
  figure: MobFigure,
  { matrix, lights, look }: MobView,
  width: number,
  height: number,
): Float32Array {
  const { texels, colors } = figure;
  const posed = figure.pose(look);
  const corners = new Float32Array((texels.length / 2) * NUMBERS);
  let corner = 0;
  for (const { quads, lit } of model.draws)
    for (const end = corner + quads * 4; corner < end; corner++) {
      const from = corner * FIGURE_NUMBERS;
      const row = (at: number) =>
        matrix[at]! * posed[from]! +
        matrix[at + 4]! * posed[from + 1]! +
        matrix[at + 8]! * posed[from + 2]! +
        matrix[at + 12]!;
      const shine = ([x, y, z]: MobView['lights'][0]) =>
        Math.max(0, posed[from + 3]! * x + posed[from + 4]! * y + posed[from + 5]! * z);
      const light = lit ? AMBIENT + DIFFUSE * (shine(lights[0]) + shine(lights[1])) : 1;
      const to = corner * NUMBERS;
      corners[to] = ((row(0) + 1) / 2) * width;
      corners[to + 1] = ((1 - row(1)) / 2) * height;
      corners[to + 2] = (row(2) + 1) / 2;
      corners[to + 3] = texels[corner * 2]!;
      corners[to + 4] = texels[corner * 2 + 1]!;
      for (let channel = 0; channel < 3; channel++)
        corners[to + 5 + channel] = Math.min(1, (colors[corner * 4 + channel]! / 255) * light);
      corners[to + 8] = colors[corner * 4 + 3]! / 255;
    }
  return corners;
}

type Color = [red: number, green: number, blue: number, opacity: number];

/** Where a texel's color starts. */
function texelAt({ width, height }: MobTexture, repeats: boolean, x: number, y: number): number {
  const column = repeats ? ((x % width) + width) % width : Math.max(0, Math.min(width - 1, x));
  const row = repeats ? ((y % height) + height) % height : Math.max(0, Math.min(height - 1, y));
  return 4 * (row * width + column);
}

/** Multiplies a color by the texture's at a place in texels, between the middles of four. */
function tintSmoothly(
  color: Color,
  texture: MobTexture,
  repeats: boolean,
  u: number,
  v: number,
): void {
  const { pixels } = texture;
  const x = Math.floor(u - 0.5);
  const y = Math.floor(v - 0.5);
  const right = u - 0.5 - x;
  const down = v - 0.5 - y;
  const a = texelAt(texture, repeats, x, y);
  const b = texelAt(texture, repeats, x + 1, y);
  const c = texelAt(texture, repeats, x, y + 1);
  const d = texelAt(texture, repeats, x + 1, y + 1);
  for (let channel = 0; channel < 4; channel++) {
    const upper = pixels[a + channel]! * (1 - right) + pixels[b + channel]! * right;
    const lower = pixels[c + channel]! * (1 - right) + pixels[d + channel]! * right;
    color[channel]! *= (upper * (1 - down) + lower * down) / 255;
  }
}

/** Puts one color onto the picture, whose colors are multiplied by their opacity. */
function mix(
  { blend, strength = 1 }: MobDraw,
  picture: Float32Array,
  at: number,
  color: Color,
): void {
  if (!blend) {
    for (let channel = 0; channel < 3; channel++) picture[at + channel] = color[channel]!;
    picture[at + 3] = 1;
    return;
  }
  const alpha = color[3];
  const behind = picture[at + 3]!;
  // Light that is added counts as opaque as it is bright.
  const adds = blend[1] === ONE;
  let brightest = 0;
  for (let channel = 0; channel < 3; channel++) {
    const own = color[channel]!;
    const under = picture[at + channel]!;
    const added = own * share(blend[0], own, under, alpha, strength);
    brightest = Math.max(brightest, added);
    picture[at + channel] = Math.min(
      1,
      added + under * share(blend[1], own, under, alpha, strength),
    );
  }
  if (adds) picture[at + 3] = Math.min(1, behind + brightest);
  else if (blend[0] === CONSTANT_ALPHA)
    picture[at + 3] = alpha * strength + behind * share(blend[1], 0, 0, alpha, strength);
  else picture[at + 3] = alpha + behind * (1 - alpha);
}

/** Draws a mob in an area of this size, or nothing if none of it is in there. */
export function paint(
  model: MobModel,
  view: MobView,
  areaWidth: number,
  areaHeight: number,
  figure: MobFigure = figureOf(model),
): Painting | undefined {
  const corners = cornersOnScreen(model, figure, view, areaWidth, areaHeight);
  const box = [Infinity, Infinity, -Infinity, -Infinity] as [number, number, number, number];
  for (let at = 0; at < corners.length; at += NUMBERS) {
    box[0] = Math.min(box[0], corners[at]!);
    box[1] = Math.min(box[1], corners[at + 1]!);
    box[2] = Math.max(box[2], corners[at]!);
    box[3] = Math.max(box[3], corners[at + 1]!);
  }
  const left = Math.max(0, Math.floor(box[0]));
  const top = Math.max(0, Math.floor(box[1]));
  const width = Math.min(areaWidth, Math.ceil(box[2])) - left;
  const height = Math.min(areaHeight, Math.ceil(box[3])) - top;
  if (!(width > 0 && height > 0)) return undefined;

  const picture = new Float32Array(width * height * 4);
  const depths = new Float32Array(width * height).fill(1);
  const color: Color = [0, 0, 0, 0];
  let first = 0;
  for (const draw of model.draws) {
    const { depth, cull, repeats = false, smooth } = draw;
    const texture = draw.texture === undefined ? undefined : model.textures[draw.texture]!;
    const [alphaTest, alphaLimit] = draw.alpha ?? [ALWAYS, 0];
    const limit = Math.round(alphaLimit * 255);
    for (const end = first + draw.quads * 4; first < end; first += 4)
      for (const triangle of TRIANGLES) {
        const [a, b, c] = triangle.map((corner) => (first + corner) * NUMBERS) as [
          number,
          number,
          number,
        ];
        const [ax, ay] = [corners[a]! - left, corners[a + 1]! - top];
        const [bx, by] = [corners[b]! - left, corners[b + 1]! - top];
        const [cx, cy] = [corners[c]! - left, corners[c + 1]! - top];
        const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        if (!area) continue;
        if (cull) {
          // Rows count downwards here, and upwards in OpenGL.
          const front = area < 0 === (cull[1] === COUNTERCLOCKWISE);
          if (cull[0] === FRONT_AND_BACK || (cull[0] === FRONT) === front) continue;
        }
        // A pixel right on an edge belongs to the triangle that has it on its upper or left side.
        // Otherwise the two halves of a see-through quad would both draw it.
        const side = Math.sign(area);
        const size = Math.abs(area);
        const [bAlong, bDown] = [(cy - ay) * side, (cx - ax) * side];
        const [cAlong, cDown] = [(by - ay) * side, (bx - ax) * side];
        const owns = (x: number, y: number) => y * side < 0 || (y === 0 && x * side > 0);
        const ownsA = owns(cx - bx, cy - by);
        const ownsB = owns(ax - cx, ay - cy);
        const ownsC = owns(bx - ax, by - ay);
        const firstRow = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
        const lastRow = Math.min(height - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
        const firstColumn = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
        const lastColumn = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
        for (let row = firstRow; row <= lastRow; row++)
          for (let column = firstColumn; column <= lastColumn; column++) {
            const x = column + 0.5 - ax;
            const y = row + 0.5 - ay;
            const nearB = x * bAlong - y * bDown;
            if (ownsB ? nearB < 0 : nearB <= 0) continue;
            const nearC = y * cDown - x * cAlong;
            if (ownsC ? nearC < 0 : nearC <= 0) continue;
            const nearA = size - nearB - nearC;
            if (ownsA ? nearA < 0 : nearA <= 0) continue;
            const inB = nearB / size;
            const inC = nearC / size;
            const inA = 1 - inB - inC;
            const between = (number: number) =>
              inA * corners[a + number]! + inB * corners[b + number]! + inC * corners[c + number]!;
            const pixel = row * width + column;
            const far = Math.fround(between(2));
            if (depth && !passes(depth[0] - NEVER, far, depths[pixel]!)) continue;
            for (let channel = 0; channel < 4; channel++) color[channel] = between(5 + channel);
            if (texture && smooth) tintSmoothly(color, texture, repeats, between(3), between(4));
            else if (texture) {
              const at = texelAt(texture, repeats, Math.floor(between(3)), Math.floor(between(4)));
              for (let channel = 0; channel < 4; channel++)
                color[channel]! *= texture.pixels[at + channel]! / 255;
            }
            if (!passes(alphaTest - NEVER, Math.round(color[3] * 255), limit)) continue;
            if (depth?.[1]) depths[pixel] = far;
            mix(draw, picture, pixel * 4, color);
          }
      }
  }

  const pixels = new Uint8ClampedArray(picture.length);
  for (let at = 0; at < pixels.length; at += 4) {
    const alpha = picture[at + 3]!;
    if (!alpha) continue;
    for (let channel = 0; channel < 3; channel++)
      pixels[at + channel] = (picture[at + channel]! / alpha) * 255;
    pixels[at + 3] = alpha * 255;
  }
  return { left, top, width, height, pixels };
}

/** Takes the place of `MobRenderer` in a browser without WebGL 2. */
export class MobPainter {
  readonly lost = false;
  private readonly canvas = document.createElement('canvas');
  private readonly figures = new Map<MobModel, MobFigure>();

  forget(model: MobModel): void {
    this.figures.delete(model);
  }

  destroy(): void {
    this.figures.clear();
  }

  draw(target: HTMLCanvasElement, model: MobModel, view: MobView): void {
    const context = target.getContext('2d');
    const own = this.canvas.getContext('2d');
    if (!context || !own) return;
    let figure = this.figures.get(model);
    if (!figure) this.figures.set(model, (figure = figureOf(model)));
    const larger = Math.ceil(target.height / MOST_ROWS);
    const [columns, rows] = [target.width, target.height].map((length) =>
      Math.max(1, Math.round(length / larger)),
    ) as [number, number];
    const painting = paint(model, view, columns, rows, figure);
    context.clearRect(0, 0, target.width, target.height);
    if (!painting) return;
    const { left, top, width, height, pixels } = painting;
    this.canvas.width = width;
    this.canvas.height = height;
    own.putImageData(new ImageData(pixels, width, height), 0, 0);
    const [wide, high] = [target.width / columns, target.height / rows];
    context.imageSmoothingEnabled = false;
    context.drawImage(this.canvas, left * wide, top * high, width * wide, height * high);
  }
}
