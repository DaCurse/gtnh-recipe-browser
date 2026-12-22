import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import type { Toolchain } from './toolchain';

/**
 * Flat 16-pixel sprites from the block texture, which also holds plants and
 * fluids. The item texture is filtered separately and stayed sharp when the
 * block texture didn't, so items such as coal would not show the fault.
 */
const FLAT_BLOCKS = ['sapling~0', 'web~0', 'deadbush~0', 'rail~0', 'ladder~0', 'iron_bars~0'];
const TEXTURE_SIZE = 16;

/** Whether every texture pixel became one evenly colored square. */
export function hasSharpPixels(rgba: Uint8Array, size: number): boolean {
  const cell = size / TEXTURE_SIZE;
  if (!Number.isInteger(cell)) return false;
  const pixels = new Uint32Array(rgba.slice().buffer);
  return pixels.every((color, index) => {
    const x = index % size;
    const y = Math.floor(index / size);
    return color === pixels[(y - (y % cell)) * size + x - (x % cell)];
  });
}

/** Reject icons that the game drew with texture smoothing. */
export async function assertSharpIcons(images: string, toolchain: Toolchain): Promise<void> {
  const blurred: string[] = [];
  for (const name of FLAT_BLOCKS) {
    const png = execFileSync('unzip', ['-p', images, `item/minecraft/${name}.png`], {
      env: toolchain.environment,
      windowsHide: true,
    });
    const { data, info } = await sharp(png)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (!hasSharpPixels(data, info.width)) blurred.push(name);
  }
  if (blurred.length)
    throw new Error(
      `The game drew blurred icons, for example ${blurred.join(', ')}. A mod smooths the block ` +
        'texture; look for a new texture filter setting (tools/data-export/client-options.ts)',
    );
}
