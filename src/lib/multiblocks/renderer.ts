import { buildProgram, closeWebGl, openWebGl, type Program } from '../webgl/context';
import { QUAD_TRIANGLES } from '../webgl/openGl';
import fragment from './block.fragment.glsl?raw';
import type { OrbitCamera } from './camera';
import faceVertex from './face.vertex.glsl?raw';
import type { MultiblockShape } from './format';
import sideVertex from './side.vertex.glsl?raw';
import { FADED, farthestFirst, packPlace, PLACE_BITS, SHAPE_BITS, type Faces } from './structure';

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
const TABLE_UNIT = MOST_TEXTURES;

const CONSTANTS = {
  DOT_COLORS: DOT_COLORS.length,
  FADED: `${FADED}u`,
  FADED_ALPHA,
  HATCH_ALPHA,
  LAYERS,
  MOST_TEXTURES,
  PLACE_BITS,
  QUAD_TRIANGLES: QUAD_TRIANGLES.join(),
  SHAPE_BITS,
  TABLE_WIDTH,
};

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
    this.gl.drawArraysInstanced(this.gl.TRIANGLES, 0, QUAD_TRIANGLES.length, this.count);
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
  private faceProgram!: Program<'u_matrix' | 'u_shapes' | 'u_textures'>;
  private sideProgram!: Program<'u_matrix' | 'u_textures' | 'u_colors' | 'u_layer'>;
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
    this.gl = openWebGl(canvas);
    try {
      this.prepare(shapes);
    } catch (reason) {
      this.destroy();
      throw reason;
    }
  }

  private prepare(shapes: readonly MultiblockShape[]): void {
    const { gl } = this;
    this.faceProgram = buildProgram(gl, { vertex: faceVertex, fragment }, CONSTANTS, [
      'u_matrix',
      'u_shapes',
      'u_textures',
    ]);
    this.sideProgram = buildProgram(gl, { vertex: sideVertex, fragment }, CONSTANTS, [
      'u_matrix',
      'u_textures',
      'u_colors',
      'u_layer',
    ]);
    this.opaque = new InstanceList(gl);
    this.translucent = new InstanceList(gl);
    this.hatches = new InstanceList(gl);
    this.marks = new InstanceList(gl);
    this.table = this.shapeTexture(shapes);
    this.textures = this.pictureTextures();
    for (const { program, uniforms } of [this.faceProgram, this.sideProgram]) {
      gl.useProgram(program);
      gl.uniform1iv(uniforms.u_textures, textureUnits);
    }
    gl.uniform3fv(
      this.sideProgram.uniforms.u_colors,
      DOT_COLORS.flat().map((value) => value / 255),
    );
    gl.useProgram(this.faceProgram.program);
    gl.uniform1i(this.faceProgram.uniforms.u_shapes, TABLE_UNIT);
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
    const place = packPlace(x, y, z);
    this.marks.set(Uint32Array.from({ length: 12 }, (_, at) => (at % 2 ? at >> 1 : place)));
    gl.uniform1f(this.sideProgram.uniforms.u_layer, layer);
    this.marks.draw();
  }

  /** Far blocks first. The order only changes when the eye enters another block. */
  private sort(eye: readonly number[]): void {
    const { translucent } = this.faces;
    const from = eye.map(Math.floor).join();
    if (translucent.length < 4 || this.sortedFrom === from) return;
    this.sortedFrom = from;
    this.translucent.set(farthestFirst(translucent, eye));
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
    // Every unit needs a texture, even one that no face uses.
    for (const unit of textureUnits) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.textures[unit] ?? this.textures[0]!);
    }
    gl.activeTexture(gl.TEXTURE0 + TABLE_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, this.table);
    gl.useProgram(this.faceProgram.program);
    gl.uniformMatrix4fv(this.faceProgram.uniforms.u_matrix, false, matrix);
    this.opaque.draw();
    gl.depthMask(false);
    this.translucent.draw();
    gl.useProgram(this.sideProgram.program);
    gl.uniformMatrix4fv(this.sideProgram.uniforms.u_matrix, false, matrix);
    // Marks lie exactly on their block. Without a nudge, rounding hides some of their sides.
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(-1, -4);
    for (const { position, layer } of options.marks) this.mark(position, layer);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    if (options.hatches) {
      gl.disable(gl.DEPTH_TEST);
      gl.uniform1f(this.sideProgram.uniforms.u_layer, -1);
      this.hatches.draw();
    }
    return next;
  }

  destroy(): void {
    closeWebGl(this.gl);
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
