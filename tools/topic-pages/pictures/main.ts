/** Draws multiblocks with the renderer of the app. `../pictures.ts` opens this page. */
import { OrbitCamera } from '../../../src/lib/multiblocks/camera';
import { StructureRenderer } from '../../../src/lib/multiblocks/renderer';
import { loadMultiblocks } from '../../../src/lib/multiblocks/repository';
import type { Bounds, Structure } from '../../../src/lib/multiblocks/structure';

declare global {
  var drawMultiblock: typeof draw;
}

/** Drawn larger and scaled down, so that edges are smooth. */
const SCALE = 2;
/** How much of the picture a structure takes that the app shows a part of at first. */
const FILL = 0.9;

const multiblocks = (await loadMultiblocks(
  async (key) => (await fetch(`/part/${key}`)).json(),
  () => undefined,
))!;

const panel = new Image();
panel.src = '/public/assets/machine-ui/nei-panel.png';
await panel.decode();

/** The part of the picture that the blocks take, from -1 to 1. */
function reach(camera: OrbitCamera, { min, max }: Bounds, aspect: number) {
  const matrix = camera.matrix(aspect, camera.target, camera.distance);
  const points = Array.from({ length: 8 }, (_, corner) => {
    const [x, y, z] = min.map((value, axis) => (corner & (1 << axis) ? max[axis]! + 1 : value));
    const row = (at: number) =>
      matrix[at]! * x! + matrix[at + 4]! * y! + matrix[at + 8]! * z! + matrix[at + 12]!;
    return { x: row(0) / row(3), y: row(1) / row(3), isBehind: row(3) <= 0 };
  });
  const range = (values: number[]) => [Math.min(...values), Math.max(...values)] as const;
  return {
    x: range(points.map(({ x }) => x)),
    y: range(points.map(({ y }) => y)),
    isBehind: points.some(({ isBehind }) => isBehind),
  };
}

function showsAll(camera: OrbitCamera, bounds: Bounds, aspect: number): boolean {
  const { x, y, isBehind } = reach(camera, bounds, aspect);
  return !isBehind && Math.max(...[...x, ...y].map(Math.abs)) <= 1;
}

/** Moves the camera as close as all blocks allow. The angle is that of the app. */
function stepBack(camera: OrbitCamera, bounds: Bounds, aspect: number) {
  let near = 0;
  let far = 10 * Math.hypot(...bounds.max.map((value, axis) => value - bounds.min[axis]! + 1));
  for (let step = 0; step < 30; step++) {
    camera.distance = (near + far) / 2;
    if (showsAll(camera, bounds, aspect)) far = camera.distance;
    else near = camera.distance;
  }
  camera.distance = far;
}

async function render(structure: Structure, width: number, height: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d')!;
  // The middle of the panel that the app shows it on.
  const { width: across, height: down } = panel;
  context.drawImage(panel, across / 2, down / 2, 1, 1, 0, 0, width, height);
  const drawing = Object.assign(document.createElement('canvas'), {
    width: width * SCALE,
    height: height * SCALE,
  });
  const cells = structure.cells(structure.defaults());
  const renderer = new StructureRenderer(
    drawing,
    structure.library.shapes,
    await multiblocks.textures(structure),
  );
  try {
    renderer.setFaces(structure.faces(cells));
    const camera = new OrbitCamera();
    const bounds = structure.bounds(cells)!;
    camera.reset(bounds, width / height);
    // Most pictures are what the app shows at first, so that it can take their place.
    const isFirstView = showsAll(camera, bounds, width / height);
    if (!isFirstView) stepBack(camera, bounds, width / height);
    renderer.draw({
      camera,
      center: structure.size.map((length) => length / 2),
      radius: Math.hypot(...structure.size) / 2 + 2,
      time: 0,
      hatches: false,
      marks: [],
    });
    context.imageSmoothingQuality = 'high';
    let [scale, left, top] = [1, 0, 0];
    if (!isFirstView) {
      // Close corners reach further than distant ones, so what is drawn isn't in the middle.
      const { x, y } = reach(camera, bounds, width / height);
      scale = FILL / (Math.max(x[1] - x[0], y[1] - y[0]) / 2);
      left = (width / 2) * (1 - scale * (1 + (x[0] + x[1]) / 2));
      top = (height / 2) * (1 - scale * (1 - (y[0] + y[1]) / 2));
    }
    context.drawImage(drawing, left, top, width * scale, height * scale);
  } finally {
    renderer.destroy();
  }
  return canvas.convertToBlob({ type: 'image/webp', quality: 0.85 });
}

/** The finished multiblock as a WebP file in base64. */
async function draw(index: number, width: number, height: number): Promise<string> {
  const blob = await render(await multiblocks.structure(index), width, height);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
}

globalThis.drawMultiblock = draw;
