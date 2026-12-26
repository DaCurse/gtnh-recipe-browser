/** Values that a shader and the app agree on. Text goes in as it is, such as `16u`. */
export type ShaderConstants = Readonly<Record<string, number | string>>;

export interface Program<Uniform extends string> {
  program: WebGLProgram;
  uniforms: Record<Uniform, WebGLUniformLocation | null>;
}

export function openWebGl(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  // Browsers tell why there is no context only in this event.
  let cause = '';
  const failed = (event: Event) => (cause = (event as WebGLContextEvent).statusMessage);
  canvas.addEventListener('webglcontextcreationerror', failed);
  const gl = canvas.getContext('webgl2', { antialias: true, powerPreference: 'low-power' });
  canvas.removeEventListener('webglcontextcreationerror', failed);
  if (!gl) throw new Error(`This browser has no WebGL 2${cause && `: ${cause}`}`);
  return gl;
}

/** Frees everything that the context holds. */
export function closeWebGl(gl: WebGL2RenderingContext): void {
  gl.getExtension('WEBGL_lose_context')?.loseContext();
}

/** The version has to stay on the first line. */
export function withConstants(source: string, constants: ShaderConstants): string {
  const lines = Object.entries(constants).map(([name, value]) => `#define ${name} ${value}\n`);
  return source.replace('\n', `\n${lines.join('')}`);
}

/** Builds a program. One that a lost context leaves unfinished draws nothing and is no error. */
export function buildProgram<Uniform extends string>(
  gl: WebGL2RenderingContext,
  sources: { vertex: string; fragment: string },
  constants: ShaderConstants,
  uniforms: readonly Uniform[],
): Program<Uniform> {
  const program = gl.createProgram();
  const check = (done: unknown, log: () => string | null) => {
    if (!done && !gl.isContextLost()) throw new Error(`A shader failed: ${log()}`);
  };
  for (const [type, source] of [
    [gl.VERTEX_SHADER, sources.vertex],
    [gl.FRAGMENT_SHADER, sources.fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, withConstants(source, constants));
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    check(gl.getShaderParameter(shader, gl.COMPILE_STATUS), () => gl.getShaderInfoLog(shader));
    // It goes together with the program.
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  check(gl.getProgramParameter(program, gl.LINK_STATUS), () => gl.getProgramInfoLog(program));
  return {
    program,
    uniforms: Object.fromEntries(
      uniforms.map((name) => [name, gl.getUniformLocation(program, name)]),
    ) as Program<Uniform>['uniforms'],
  };
}
