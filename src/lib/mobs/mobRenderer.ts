import { buildProgram, closeWebGl, openWebGl, type Program } from '../webgl/context';
import { ALWAYS, NEVER, QUAD_TRIANGLES, SRC_ALPHA, SRC_COLOR } from '../webgl/openGl';
import fragment from './mob.fragment.glsl?raw';
import vertex from './mob.vertex.glsl?raw';
import { FIGURE_NUMBERS, figureOf, type MobFigure } from './mobFigure';
import type { MobDraw, MobModel } from './mobFormat';
import { MobPainter } from './mobPainter';
import { AMBIENT, DIFFUSE, type MobView } from './mobView';

const UNIFORMS = [
  'u_matrix',
  'u_size',
  'u_lit',
  'u_first',
  'u_second',
  'u_textured',
  'u_blended',
  'u_test',
  'u_limit',
  'u_adds',
] as const;

const FIGURE_STRIDE = FIGURE_NUMBERS * Float32Array.BYTES_PER_ELEMENT;

interface Loaded {
  shape: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  /** The one of them with the corners of `figure`. */
  corners: WebGLBuffer;
  figure: MobFigure;
  /** The poses that the graphics card has. */
  posed: string;
  textures: WebGLTexture[];
  sizes: Array<[number, number]>;
}

/**
 * Mixes the colors as the game does. The page shows through the picture, so its opacity has to
 * follow. Light that is added to what is behind it counts as opaque as it is bright, because a
 * see-through picture cannot be brighter than its opacity.
 */
function mix(
  gl: WebGL2RenderingContext,
  light: WebGLUniformLocation | null,
  blend: MobDraw['blend'],
  strength: number,
): void {
  const adds = blend?.[1] === gl.ONE;
  gl.uniform1i(light, adds ? blend[0] : 0);
  if (!blend) {
    gl.disable(gl.BLEND);
    return;
  }
  gl.enable(gl.BLEND);
  if (adds) gl.blendFunc(gl.ONE, gl.ONE);
  else if (blend[0] === gl.CONSTANT_ALPHA) {
    gl.blendColor(0, 0, 0, strength);
    gl.blendFunc(...blend);
  } else gl.blendFuncSeparate(...blend, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
}

/** Repeats the draws of the game. All mobs on a page share one graphics context. */
class MobRenderer {
  private readonly canvas = document.createElement('canvas');
  private readonly gl: WebGL2RenderingContext;
  private readonly uniforms: Program<(typeof UNIFORMS)[number]>['uniforms'];
  private readonly models = new Map<MobModel, Loaded>();

  constructor() {
    const gl = openWebGl(this.canvas);
    this.gl = gl;
    try {
      const constants = { AMBIENT, DIFFUSE, SRC_ALPHA, SRC_COLOR };
      const { program, uniforms } = buildProgram(gl, { vertex, fragment }, constants, UNIFORMS);
      if (this.lost) throw new Error('The browser ended the graphics context');
      gl.useProgram(program);
      this.uniforms = uniforms;
    } catch (reason) {
      this.destroy();
      throw reason;
    }
  }

  get lost(): boolean {
    return this.gl.isContextLost();
  }

  private load(model: MobModel): Loaded {
    const known = this.models.get(model);
    if (known) return known;
    const { gl } = this;
    const figure = figureOf(model);
    const { texels, colors } = figure;
    const indices = new Uint32Array((texels.length / 8) * QUAD_TRIANGLES.length);
    for (let at = 0; at < indices.length; at++) {
      const corner = at % QUAD_TRIANGLES.length;
      indices[at] = ((at - corner) / QUAD_TRIANGLES.length) * 4 + QUAD_TRIANGLES[corner]!;
    }

    const shape = gl.createVertexArray();
    gl.bindVertexArray(shape);
    const buffers = Array.from({ length: 4 }, () => gl.createBuffer());
    const [corners, places, tints, order] = buffers as [
      WebGLBuffer,
      WebGLBuffer,
      WebGLBuffer,
      WebGLBuffer,
    ];
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, order);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, places);
    gl.bufferData(gl.ARRAY_BUFFER, texels, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, tints);
    gl.bufferData(gl.ARRAY_BUFFER, colors, gl.STATIC_DRAW);
    for (const [location, size, type, stride, offset, buffer] of [
      [0, 3, gl.FLOAT, FIGURE_STRIDE, 0, corners],
      [1, 2, gl.FLOAT, 0, 0, places],
      [2, 4, gl.UNSIGNED_BYTE, 0, 0, tints],
      [3, 3, gl.FLOAT, FIGURE_STRIDE, FIGURE_STRIDE / 2, corners],
    ] as const) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, type, type !== gl.FLOAT, stride, offset);
    }
    const textures = model.textures.map(({ width, height, pixels }) => {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        width,
        height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        Uint8Array.from(pixels),
      );
      return texture;
    });
    const loaded: Loaded = {
      figure,
      posed: '',
      shape,
      buffers,
      corners,
      textures,
      sizes: model.textures.map(({ width, height }): [number, number] => [width, height]),
    };
    this.models.set(model, loaded);
    return loaded;
  }

  forget(model: MobModel): void {
    const loaded = this.models.get(model);
    if (!loaded) return;
    this.models.delete(model);
    this.gl.deleteVertexArray(loaded.shape);
    for (const buffer of loaded.buffers) this.gl.deleteBuffer(buffer);
    for (const texture of loaded.textures) this.gl.deleteTexture(texture);
  }

  destroy(): void {
    closeWebGl(this.gl);
  }

  /** Draws into a canvas of its own and copies the picture to the page's. */
  draw(target: HTMLCanvasElement, model: MobModel, view: MobView): void {
    const { gl, canvas, uniforms } = this;
    const { width, height } = target;
    if (canvas.width < width || canvas.height < height) {
      canvas.width = Math.max(canvas.width, width);
      canvas.height = Math.max(canvas.height, height);
    }
    gl.viewport(0, 0, width, height);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const loaded = this.load(model);
    const { shape, textures, sizes } = loaded;
    gl.bindVertexArray(shape);
    const posed = loaded.figure.moves ? String(view.look) : 'still';
    if (loaded.posed !== posed) {
      gl.bindBuffer(gl.ARRAY_BUFFER, loaded.corners);
      gl.bufferData(gl.ARRAY_BUFFER, loaded.figure.pose(view.look), gl.DYNAMIC_DRAW);
      loaded.posed = posed;
    }
    gl.uniformMatrix4fv(uniforms.u_matrix, false, view.matrix);
    gl.uniform3f(uniforms.u_first, ...view.lights[0]);
    gl.uniform3f(uniforms.u_second, ...view.lights[1]);
    let first = 0;
    for (const draw of model.draws) {
      const { quads, texture, depth, cull } = draw;
      const { blend } = draw;
      const [test, limit] = draw.alpha ?? [ALWAYS, 0];
      gl.uniform1i(uniforms.u_textured, texture === undefined ? 0 : 1);
      gl.uniform1i(uniforms.u_lit, draw.lit ? 1 : 0);
      gl.uniform1i(uniforms.u_blended, blend ? 1 : 0);
      gl.uniform1i(uniforms.u_test, test - NEVER);
      gl.uniform1f(uniforms.u_limit, limit);
      if (texture !== undefined) {
        gl.bindTexture(gl.TEXTURE_2D, textures[texture]!);
        const wrap = draw.repeats ? gl.REPEAT : gl.CLAMP_TO_EDGE;
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
        const filter = draw.smooth ? gl.LINEAR : gl.NEAREST;
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.uniform2f(uniforms.u_size, ...sizes[texture]!);
      } else gl.uniform2f(uniforms.u_size, 1, 1);
      mix(gl, uniforms.u_adds, blend, draw.strength ?? 1);
      if (depth) {
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(depth[0]);
        gl.depthMask(depth[1] !== 0);
      } else gl.disable(gl.DEPTH_TEST);
      if (cull) {
        gl.enable(gl.CULL_FACE);
        gl.cullFace(cull[0]);
        gl.frontFace(cull[1]);
      } else gl.disable(gl.CULL_FACE);
      const count = quads * QUAD_TRIANGLES.length;
      gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, first * 4);
      first += count;
    }
    const context = target.getContext('2d');
    if (!context) throw new Error('This browser has no 2D canvas');
    context.clearRect(0, 0, width, height);
    // WebGL counts rows from the bottom.
    context.drawImage(canvas, 0, canvas.height - height, width, height, 0, 0, width, height);
  }
}

let shared: MobRenderer | MobPainter | undefined;
/** The painter rests this many times as long as it draws, so that the page stays quick. */
const RESTS = 4;
const users = new Map<MobModel, number>();
/** A page that changes often shows the same mob again a moment later. */
const KEPT_MILLISECONDS = 5_000;

function forgetUnused(model: MobModel): void {
  if (users.get(model)) return;
  users.delete(model);
  shared?.forget(model);
  if (users.size) return;
  shared?.destroy();
  shared = undefined;
}

function drawShared(target: HTMLCanvasElement, model: MobModel, view: MobView): void {
  if (shared?.lost) shared = undefined;
  try {
    shared ??= new MobRenderer();
    shared.draw(target, model, view);
  } catch (error) {
    if (shared instanceof MobPainter) throw error;
    // No WebGL 2, or a driver that fails.
    shared?.destroy();
    shared = new MobPainter();
    shared.draw(target, model, view);
  }
}

/** Shows a model for as long as a page uses it. The browser may end the graphics context. */
export function useMob(model: MobModel): {
  /** Gives the milliseconds to wait before it draws again. */
  draw: (target: HTMLCanvasElement, view: MobView) => number;
  stop: () => void;
} {
  users.set(model, (users.get(model) ?? 0) + 1);
  return {
    draw: (target, view) => {
      const start = performance.now();
      drawShared(target, model, view);
      return shared instanceof MobPainter ? (performance.now() - start) * RESTS : 0;
    },
    stop: () => {
      users.set(model, users.get(model)! - 1);
      setTimeout(() => forgetUnused(model), KEPT_MILLISECONDS);
    },
  };
}
