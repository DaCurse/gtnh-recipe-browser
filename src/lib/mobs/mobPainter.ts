import { CORNER_NUMBERS, numbersOf, TEXEL_STEPS, type MobDraw, type MobModel } from './mobFormat';
import { figureOf, type MobFigure } from './mobFigure';
import type { MobView } from './mobView';

// Draws mobs without a graphics card, by the same rules as the shaders of `mobRenderer.ts`.
// Edges and textures stay hard.

/** OpenGL's numbers. */
const NEVER = 0x200;
const ALWAYS = 0x207;
const FRONT = 0x404;
const FRONT_AND_BACK = 0x408;
const COUNTERCLOCKWISE = 0x901;
/** The two triangles that the game makes of a quad. */
const TRIANGLES = [
  [0, 1, 3],
  [1, 2, 3],
] as const;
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
    case 0:
      return 0;
    case 0x300:
      return own;
    case 0x301:
      return 1 - own;
    case 0x302:
      return alpha;
    case 0x303:
      return 1 - alpha;
    case 0x306:
      return behind;
    case 0x307:
      return 1 - behind;
    case 0x8003:
      return strength;
    case 0x8004:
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
  const posed = figure.pose(look);
  const numbers = numbersOf(model.corners);
  const count = numbers.length / CORNER_NUMBERS;
  const corners = new Float32Array(count * NUMBERS);
  let corner = 0;
  for (const { quads, lit } of model.draws)
    for (const end = corner + quads * 4; corner < end; corner++) {
      const [x, y, z, ...normal] = posed.subarray(corner * 6, corner * 6 + 6) as unknown as [
        number,
        number,
        number,
        ...number[],
      ];
      const row = (at: number) =>
        matrix[at]! * x + matrix[at + 4]! * y + matrix[at + 8]! * z + matrix[at + 12]!;
      const shine = (light: readonly number[]) =>
        Math.max(
          0,
          normal.reduce((sum, value, axis) => sum + value * light[axis]!, 0),
        );
      const light = lit ? 0.4 + 0.6 * (shine(lights[0]) + shine(lights[1])) : 1;
      const color = (channel: number) => model.colors[channel * count + corner]! / 255;
      corners.set(
        [
          ((row(0) + 1) / 2) * width,
          ((1 - row(1)) / 2) * height,
          (row(2) + 1) / 2,
          numbers[3 * count + corner]! / TEXEL_STEPS,
          numbers[4 * count + corner]! / TEXEL_STEPS,
          ...[0, 1, 2].map((channel) => Math.min(1, color(channel) * light)),
          color(3),
        ],
        corner * NUMBERS,
      );
    }
  return corners;
}

/** Puts one color onto the picture, whose colors are multiplied by their opacity. */
function mix(
  { blend, strength = 1 }: MobDraw,
  picture: Float32Array,
  at: number,
  color: readonly [number, number, number],
  alpha: number,
): void {
  if (!blend) {
    picture.set([...color, 1], at);
    return;
  }
  const behind = picture[at + 3]!;
  // Light that is added counts as opaque as it is bright.
  const adds = blend[1] === 1;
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
  picture[at + 3] = Math.min(1, adds ? behind + brightest : alpha + behind * (1 - alpha));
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
  let first = 0;
  for (const draw of model.draws) {
    const { depth, cull, repeats } = draw;
    const texture = draw.texture === undefined ? undefined : model.textures[draw.texture]!;
    const [alphaTest, alphaLimit] = draw.alpha ?? [ALWAYS, 0];
    const limit = Math.round(alphaLimit * 255);
    const texel = (place: number, size: number) => {
      const at = Math.floor(place);
      return repeats ? ((at % size) + size) % size : Math.max(0, Math.min(size - 1, at));
    };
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
        const firstRow = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
        const lastRow = Math.min(height - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
        const firstColumn = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
        const lastColumn = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
        for (let row = firstRow; row <= lastRow; row++)
          for (let column = firstColumn; column <= lastColumn; column++) {
            const x = column + 0.5 - ax;
            const y = row + 0.5 - ay;
            const inB = (x * (cy - ay) - y * (cx - ax)) / area;
            const inC = ((bx - ax) * y - (by - ay) * x) / area;
            const inA = 1 - inB - inC;
            if (inA < 0 || inB < 0 || inC < 0) continue;
            const between = (number: number) =>
              inA * corners[a + number]! + inB * corners[b + number]! + inC * corners[c + number]!;
            const pixel = row * width + column;
            const far = Math.fround(between(2));
            if (depth && !passes(depth[0] - NEVER, far, depths[pixel]!)) continue;
            const color: [number, number, number] = [between(5), between(6), between(7)];
            let alpha = between(8);
            if (texture) {
              const { pixels } = texture;
              const at =
                4 *
                (texel(between(4), texture.height) * texture.width +
                  texel(between(3), texture.width));
              for (let channel = 0; channel < 3; channel++)
                color[channel]! *= pixels[at + channel]! / 255;
              alpha *= pixels[at + 3]! / 255;
            }
            if (!passes(alphaTest - NEVER, Math.round(alpha * 255), limit)) continue;
            if (depth?.[1]) depths[pixel] = far;
            mix(draw, picture, pixel * 4, color, alpha);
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
