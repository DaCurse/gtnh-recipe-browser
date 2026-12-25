import { CORNER_NUMBERS, numbersOf, TEXEL_STEPS, type MobDraw, type MobModel } from './mobFormat';
import { figureOf, type MobFigure } from './mobFigure';
import { MobPainter } from './mobPainter';
import type { MobView } from './mobView';

const VERTEX = `#version 300 es
layout(location = 0) in vec3 a_place;
layout(location = 1) in vec2 a_texel;
layout(location = 2) in vec4 a_color;
layout(location = 3) in vec3 a_normal;
uniform mat4 u_matrix;
uniform vec2 u_size;
uniform bool u_lit;
uniform vec3 u_first;
uniform vec3 u_second;
// Smooth edges must not read beyond the edge of the texture.
centroid out vec2 v_place;
out vec4 v_color;
void main() {
  gl_Position = u_matrix * vec4(a_place, 1.0);
  v_place = a_texel / u_size;
  // RenderHelper.enableStandardItemLighting
  float light = 0.4 + 0.6 * (max(dot(a_normal, u_first), 0.0) + max(dot(a_normal, u_second), 0.0));
  v_color = u_lit ? vec4(min(a_color.rgb * light, 1.0), a_color.a) : a_color;
}`;

/** The tests have the order of OpenGL's numbers: never, less, equal, up to always. */
const FRAGMENT = `#version 300 es
precision highp float;
const int SRC_COLOR = 0x300;
const int SRC_ALPHA = 0x302;
uniform sampler2D u_texture;
uniform bool u_textured;
uniform bool u_blended;
uniform int u_test;
uniform float u_limit;
uniform int u_adds;
centroid in vec2 v_place;
in vec4 v_color;
out vec4 color;
void main() {
  color = v_color;
  if (u_textured) color *= texture(u_texture, v_place);
  float alpha = floor(color.a * 255.0 + 0.5);
  float limit = floor(u_limit * 255.0 + 0.5);
  bool passes =
    (u_test & 1) != 0 && alpha < limit ||
    (u_test & 2) != 0 && alpha == limit ||
    (u_test & 4) != 0 && alpha > limit;
  if (!passes) discard;
  if (!u_blended) color.a = 1.0;
  if (u_adds != 0) {
    if (u_adds == SRC_ALPHA) color.rgb *= color.a;
    if (u_adds == SRC_COLOR) color.rgb *= color.rgb;
    color.a = max(color.r, max(color.g, color.b));
  }
}`;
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

const GL_NEVER = 0x200;
const ALWAYS = 7;
/** Texture place and color, which stay, and place and direction, which move. */
const FIXED_STRIDE = 2 * 4 + 4;
const MOVING_STRIDE = 6 * 4;
/** The two triangles that the game makes of a quad. */
const TRIANGLES = [0, 1, 3, 1, 2, 3];

interface Loaded {
  shape: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  figure: MobFigure;
  /** The poses that the graphics card has. */
  posed: string;
  textures: WebGLTexture[];
  sizes: Array<[number, number]>;
}

function buildProgram(gl: WebGL2RenderingContext): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(`The mob shader failed: ${gl.getProgramInfoLog(program) ?? 'context lost'}`);
  return program;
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
  private readonly uniforms: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
  private readonly models = new Map<MobModel, Loaded>();

  constructor() {
    const gl = this.canvas.getContext('webgl2', { alpha: true, antialias: true });
    if (!gl) throw new Error('This browser has no WebGL 2');
    this.gl = gl;
    const program = buildProgram(gl);
    gl.useProgram(program);
    this.uniforms = Object.fromEntries(
      UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]),
    ) as typeof this.uniforms;
  }

  get lost(): boolean {
    return this.gl.isContextLost();
  }

  private load(model: MobModel): Loaded {
    const known = this.models.get(model);
    if (known) return known;
    const { gl } = this;
    const figure = figureOf(model);
    const numbers = numbersOf(model.corners);
    const count = numbers.length / CORNER_NUMBERS;
    const data = new ArrayBuffer(count * FIXED_STRIDE);
    const floats = new Float32Array(data);
    const bytes = new Uint8Array(data);
    for (let corner = 0; corner < count; corner++) {
      const at = corner * FIXED_STRIDE;
      for (let axis = 0; axis < 2; axis++)
        floats[at / 4 + axis] = numbers[(3 + axis) * count + corner]! / TEXEL_STEPS;
      for (let channel = 0; channel < 4; channel++)
        bytes[at + 8 + channel] = model.colors[channel * count + corner]!;
    }
    const indices = new Uint32Array((count / 4) * TRIANGLES.length);
    for (let at = 0; at < indices.length; at++)
      indices[at] = Math.floor(at / TRIANGLES.length) * 4 + TRIANGLES[at % TRIANGLES.length]!;

    const shape = gl.createVertexArray();
    gl.bindVertexArray(shape);
    const buffers = [gl.createBuffer(), gl.createBuffer(), gl.createBuffer()];
    const [fixed, moving, order] = buffers as [WebGLBuffer, WebGLBuffer, WebGLBuffer];
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, order);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, fixed);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    for (const [location, size, type, stride, offset, buffer] of [
      [1, 2, gl.FLOAT, FIXED_STRIDE, 0, fixed],
      [2, 4, gl.UNSIGNED_BYTE, FIXED_STRIDE, 8, fixed],
      [0, 3, gl.FLOAT, MOVING_STRIDE, 0, moving],
      [3, 3, gl.FLOAT, MOVING_STRIDE, 12, moving],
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
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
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
      gl.bindBuffer(gl.ARRAY_BUFFER, loaded.buffers[1]!);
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
      const [test, limit] = draw.alpha ?? [GL_NEVER + ALWAYS, 0];
      gl.uniform1i(uniforms.u_textured, texture === undefined ? 0 : 1);
      gl.uniform1i(uniforms.u_lit, draw.lit ? 1 : 0);
      gl.uniform1i(uniforms.u_blended, blend ? 1 : 0);
      gl.uniform1i(uniforms.u_test, test - GL_NEVER);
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
      const count = quads * TRIANGLES.length;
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
