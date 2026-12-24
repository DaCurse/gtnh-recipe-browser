import type { OrbitCamera } from './camera';
import type { MultiblockShape } from './format';
import { FADED, SHAPE_BITS, type Faces } from './structure';

/** Pixels of the textures in use: square layers of one size, in the order of the sprites. */
export interface TextureLayers {
  size: number;
  count: number;
  pixels: Uint8Array;
}

/** The pictures of a texture that moves. */
export interface SpriteFrames {
  layer: number;
  /** Pairs of frame and duration in game ticks. */
  animation: ReadonlyArray<readonly [frame: number, ticks: number]>;
  picture: (frame: number) => Uint8Array;
}

/** Colors the game gives the hint dots, by dot number. */
const DOT_COLORS: ReadonlyArray<readonly [number, number, number]> = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 0],
  [255, 0, 255],
  [0, 255, 255],
  [255, 165, 0],
  [128, 0, 128],
  [0, 100, 0],
  [139, 0, 0],
  [0, 0, 139],
  [0, 139, 139],
];
const HATCH_ALPHA = 150 / 255;
const FADED_ALPHA = 0.3;
const TICK = 50;
/** Texels in a row of the shape table. A shape takes four. */
const TABLE_WIDTH = 1024;
/** What every device can hold in one texture. Large multiblocks take several of them. */
const LAYERS = 256;
const MOST_TEXTURES = 4;
const textureUnits = Array.from({ length: MOST_TEXTURES }, (_, index) => index);

const QUAD_VERTEX = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
layout(location = 0) in uvec2 a_instance;
uniform mat4 u_matrix;
uniform usampler2D u_shapes;
out vec2 v_uv;
out vec4 v_color;
flat out float v_layer;
const int CORNERS[6] = int[6](0, 1, 2, 0, 2, 3);
float number(uint value) {
  return float(int(value << 16) >> 16) / 256.0;
}
void main() {
  uint shape = a_instance.y & ${(1 << SHAPE_BITS) - 1}u;
  int texel = int(shape) * 4 + CORNERS[gl_VertexID];
  uvec4 corner = texelFetch(u_shapes, ivec2(texel % ${TABLE_WIDTH}, texel / ${TABLE_WIDTH}), 0);
  vec3 block = vec3(a_instance.x & 1023u, (a_instance.x >> 10) & 1023u, a_instance.x >> 20);
  vec3 position = vec3(number(corner.x), number(corner.x >> 16), number(corner.y));
  gl_Position = u_matrix * vec4(block + position, 1.0);
  v_uv = vec2(number(corner.y >> 16), number(corner.z));
  v_color = vec4(
    corner.w & 255u, (corner.w >> 8) & 255u, (corner.w >> 16) & 255u, corner.w >> 24) / 255.0;
  if ((a_instance.y & ${FADED}u) != 0u) v_color.a *= ${FADED_ALPHA};
  v_layer = float((a_instance.y & ${FADED - 1}u) >> ${SHAPE_BITS});
}`;

const SIDE_VERTEX = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in uvec2 a_instance;
uniform mat4 u_matrix;
uniform vec3 u_colors[12];
uniform float u_layer;
out vec2 v_uv;
out vec4 v_color;
flat out float v_layer;
const vec2 CORNERS[6] = vec2[6](
  vec2(0, 0), vec2(1, 0), vec2(1, 1), vec2(0, 0), vec2(1, 1), vec2(0, 1));
void main() {
  uint side = a_instance.y & 7u;
  vec2 corner = CORNERS[gl_VertexID];
  vec3 position =
    side == 0u ? vec3(corner.x, 0.0, corner.y) :
    side == 1u ? vec3(corner.x, 1.0, 1.0 - corner.y) :
    side == 2u ? vec3(1.0 - corner.x, corner.y, 0.0) :
    side == 3u ? vec3(corner.x, corner.y, 1.0) :
    side == 4u ? vec3(0.0, corner.y, corner.x) :
    vec3(1.0, corner.y, 1.0 - corner.x);
  vec3 block = vec3(a_instance.x & 1023u, (a_instance.x >> 10) & 1023u, a_instance.x >> 20);
  gl_Position = u_matrix * vec4(block + position, 1.0);
  v_uv = vec2(corner.x, 1.0 - corner.y);
  v_layer = u_layer;
  v_color = u_layer < 0.0
    ? vec4(u_colors[(a_instance.y >> 3) % 12u], ${HATCH_ALPHA})
    : vec4(1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2DArray;
${textureUnits.map((index) => `uniform sampler2DArray u_textures${index};`).join('\n')}
in vec2 v_uv;
in vec4 v_color;
flat in float v_layer;
out vec4 color;
void main() {
  vec2 across = dFdx(v_uv);
  vec2 down = dFdy(v_uv);
  int group = int(v_layer) / ${LAYERS};
  vec3 place = vec3(v_uv, v_layer - float(group * ${LAYERS}));
  vec4 texel = vec4(1.0);
  if (v_layer >= 0.0) {
${textureUnits
  .map(
    (index) =>
      `    ${index ? 'else ' : ''}if (group == ${index}) texel = textureGrad(u_textures${index}, place, across, down);`,
  )
  .join('\n')}
  }
  texel *= v_color;
  if (texel.a < 0.1) discard;
  color = vec4(texel.rgb * texel.a, texel.a);
}`;

function program(gl: WebGL2RenderingContext, vertex: string): WebGLProgram {
  const result = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(result, shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost())
      throw new Error(`The 3D view did not start: ${gl.getShaderInfoLog(shader)}`);
  }
  gl.linkProgram(result);
  if (!gl.getProgramParameter(result, gl.LINK_STATUS) && !gl.isContextLost())
    throw new Error(`The 3D view did not start: ${gl.getProgramInfoLog(result)}`);
  return result;
}

/** A list of 8-byte instances on the graphics card, each drawn as one quad. */
class InstanceList {
  count = 0;
  private readonly buffer: WebGLBuffer;
  private readonly vertices: WebGLVertexArrayObject;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.buffer = gl.createBuffer();
    this.vertices = gl.createVertexArray();
    gl.bindVertexArray(this.vertices);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribIPointer(0, 2, gl.UNSIGNED_INT, 8, 0);
    gl.vertexAttribDivisor(0, 1);
  }

  set(values: Uint32Array): void {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, values, gl.DYNAMIC_DRAW);
    this.count = values.length / 2;
  }

  draw(): void {
    if (!this.count) return;
    this.gl.bindVertexArray(this.vertices);
    this.gl.drawArraysInstanced(this.gl.TRIANGLES, 0, 6, this.count);
  }
}

/** Which picture of a texture shows, and for how long it stays that way. */
function frameAt(steps: SpriteFrames['animation'], tick: number): [frame: number, ticks: number] {
  let left = tick % steps.reduce((total, [, ticks]) => total + ticks, 0);
  for (const [frame, ticks] of steps) {
    if (left < ticks) return [frame, ticks - left];
    left -= ticks;
  }
  return [0, 1];
}

/**
 * Draws a structure with WebGL. Every shape lives once in a table on the
 * graphics card, and a visible face is only its block, its shape and its
 * texture, so the largest multiblocks take a few megabytes and three draw calls.
 */
export class StructureRenderer {
  private readonly gl: WebGL2RenderingContext;
  private quadProgram!: WebGLProgram;
  private sideProgram!: WebGLProgram;
  private opaque!: InstanceList;
  private translucent!: InstanceList;
  private hatches!: InstanceList;
  private marks!: InstanceList;
  private table!: WebGLTexture;
  /** Each holds the next `LAYERS` pictures. */
  private textures!: WebGLTexture[];
  private frames: SpriteFrames[] = [];
  /** The picture each moving texture shows, by layer. */
  private readonly shown = new Map<number, number>();
  private faces: Faces = {
    opaque: new Uint32Array(),
    translucent: new Uint32Array(),
    moving: new Set(),
  };
  private sortedFrom = '';

  constructor(
    private readonly canvas: HTMLCanvasElement,
    shapes: readonly MultiblockShape[],
    private readonly pictures: TextureLayers,
  ) {
    const gl = canvas.getContext('webgl2', { antialias: true, powerPreference: 'low-power' });
    if (!gl) throw new Error('This browser has no WebGL 2');
    this.gl = gl;
    try {
      this.prepare(shapes);
    } catch (reason) {
      this.destroy();
      throw reason;
    }
  }

  private prepare(shapes: readonly MultiblockShape[]): void {
    const { gl } = this;
    this.quadProgram = program(gl, QUAD_VERTEX);
    this.sideProgram = program(gl, SIDE_VERTEX);
    this.opaque = new InstanceList(gl);
    this.translucent = new InstanceList(gl);
    this.hatches = new InstanceList(gl);
    this.marks = new InstanceList(gl);
    this.table = this.shapeTexture(shapes);
    this.textures = this.pictureTextures();
    for (const [name, unit] of [
      ['u_shapes', 0] as const,
      ...textureUnits.map((index) => [`u_textures${index}`, index + 1] as const),
    ])
      for (const target of [this.quadProgram, this.sideProgram]) {
        gl.useProgram(target);
        gl.uniform1i(gl.getUniformLocation(target, name), unit);
      }
    gl.useProgram(this.sideProgram);
    gl.uniform3fv(
      gl.getUniformLocation(this.sideProgram, 'u_colors'),
      DOT_COLORS.flat().map((value) => value / 255),
    );
  }

  private shapeTexture(shapes: readonly MultiblockShape[]): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    const values = shapeTable(shapes);
    const rows = values.length / 4 / TABLE_WIDTH;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32UI,
      TABLE_WIDTH,
      rows,
      0,
      gl.RGBA_INTEGER,
      gl.UNSIGNED_INT,
      values,
    );
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D, filter, gl.NEAREST);
    return texture;
  }

  private pictureTextures(): WebGLTexture[] {
    const { gl } = this;
    const { size, count, pixels } = this.pictures;
    const needed = Math.ceil(count / LAYERS);
    if (needed > MOST_TEXTURES) throw new Error(`The multiblock has ${count} textures`);
    return Array.from({ length: needed }, (_, index) => {
      const first = index * LAYERS;
      const layers = Math.min(LAYERS, count - first);
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
      gl.texImage3D(
        gl.TEXTURE_2D_ARRAY,
        0,
        gl.RGBA8,
        size,
        size,
        layers,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pixels.subarray(first * size * size * 4, (first + layers) * size * size * 4),
      );
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return texture;
    });
  }

  setFrames(frames: SpriteFrames[]): void {
    this.frames = frames;
  }

  setFaces(faces: Faces): void {
    this.faces = faces;
    this.opaque.set(faces.opaque);
    this.translucent.set(faces.translucent);
    this.sortedFrom = '';
  }

  setHatches(faces: Uint32Array): void {
    this.hatches.set(faces);
  }

  /** Marks blocks with one of the textures that follow the multiblock's own. */
  private mark(position: readonly number[], layer: number): void {
    const { gl } = this;
    const [x, y, z] = position as [number, number, number];
    const place = x | (y << 10) | (z << 20);
    this.marks.set(Uint32Array.from({ length: 12 }, (_, at) => (at % 2 ? at >> 1 : place)));
    gl.uniform1f(gl.getUniformLocation(this.sideProgram, 'u_layer'), layer);
    this.marks.draw();
  }

  /** Far blocks first. The order only changes when the eye enters another block. */
  private sort(eye: readonly number[]): void {
    const { translucent } = this.faces;
    const from = eye.map(Math.floor).join();
    if (translucent.length < 4 || this.sortedFrom === from) return;
    this.sortedFrom = from;
    const count = translucent.length / 2;
    const distance = new Float32Array(count);
    for (let index = 0; index < count; index++) {
      const place = translucent[index * 2]!;
      const x = (place & 1023) + 0.5 - eye[0]!;
      const y = ((place >> 10) & 1023) + 0.5 - eye[1]!;
      const z = (place >>> 20) + 0.5 - eye[2]!;
      distance[index] = x * x + y * y + z * z;
    }
    const order = Uint32Array.from({ length: count }, (_, index) => index);
    order.sort((left, right) => distance[right]! - distance[left]! || left - right);
    const sorted = new Uint32Array(translucent.length);
    for (let index = 0; index < count; index++) {
      sorted[index * 2] = translucent[order[index]! * 2]!;
      sorted[index * 2 + 1] = translucent[order[index]! * 2 + 1]!;
    }
    this.translucent.set(sorted);
  }

  /** Shows the pictures of this moment. Returns how long they stay, in milliseconds. */
  private animate(time: number): number {
    const { gl } = this;
    const { size } = this.pictures;
    const tick = Math.floor(time / TICK);
    let next = Infinity;
    const changed = new Set<WebGLTexture>();
    for (const { layer, animation, picture } of this.frames) {
      if (!this.faces.moving.has(layer)) continue;
      const [frame, ticks] = frameAt(animation, tick);
      next = Math.min(next, ticks);
      if ((this.shown.get(layer) ?? 0) === frame) continue;
      this.shown.set(layer, frame);
      const texture = this.textures[Math.floor(layer / LAYERS)]!;
      changed.add(texture);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
      gl.texSubImage3D(
        gl.TEXTURE_2D_ARRAY,
        0,
        0,
        0,
        layer % LAYERS,
        size,
        size,
        1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        picture(frame),
      );
    }
    for (const texture of changed) {
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    }
    return next * TICK;
  }

  draw(options: {
    camera: OrbitCamera;
    /** The blocks reach `radius` from `center`. */
    center: readonly number[];
    radius: number;
    time: number;
    hatches: boolean;
    marks: ReadonlyArray<{ position: readonly number[]; layer: number }>;
  }): number {
    const { gl, canvas } = this;
    const next = this.animate(options.time);
    this.sort(options.camera.eye);
    const matrix = options.camera.matrix(
      canvas.width / canvas.height,
      options.center,
      options.radius,
    );
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const [unit, target, texture] of [
      [0, gl.TEXTURE_2D, this.table] as const,
      // Every unit needs a texture, even one that no face uses.
      ...textureUnits.map(
        (index) =>
          [index + 1, gl.TEXTURE_2D_ARRAY, this.textures[index] ?? this.textures[0]!] as const,
      ),
    ]) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(target, texture);
    }
    gl.useProgram(this.quadProgram);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.quadProgram, 'u_matrix'), false, matrix);
    this.opaque.draw();
    gl.depthMask(false);
    this.translucent.draw();
    gl.useProgram(this.sideProgram);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.sideProgram, 'u_matrix'), false, matrix);
    // Marks lie exactly on their block. Without a nudge, rounding hides some of their sides.
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(-1, -4);
    for (const { position, layer } of options.marks) this.mark(position, layer);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    if (options.hatches) {
      gl.disable(gl.DEPTH_TEST);
      gl.uniform1f(gl.getUniformLocation(this.sideProgram, 'u_layer'), -1);
      this.hatches.draw();
    }
    return next;
  }

  destroy(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/** Four texels for each shape, one per corner: x and y, z and u, v, color. */
function shapeTable(shapes: readonly MultiblockShape[]): Uint32Array {
  const rows = Math.max(1, Math.ceil((shapes.length * 4) / TABLE_WIDTH));
  const table = new Uint32Array(rows * TABLE_WIDTH * 4);
  const pair = (low: number, high: number) => ((low & 0xffff) | (high << 16)) >>> 0;
  for (const [shape, { corners, colors }] of shapes.entries())
    for (let corner = 0; corner < 4; corner++) {
      const [x, y, z, u, v] = corners.slice(corner * 5, corner * 5 + 5) as [
        number,
        number,
        number,
        number,
        number,
      ];
      table.set([pair(x, y), pair(z, u), pair(v, 0), colors[corner]!], (shape * 4 + corner) * 4);
    }
  return table;
}
