import { createHash } from 'node:crypto';
import sharp from 'sharp';
import type { MultiblockSprite, TextureSheet } from '../../src/lib/multiblocks/format';

/** Sheets this size take one request and hold what a few multiblocks need. */
const COLUMNS = 16;
const CELLS = COLUMNS * COLUMNS;

export interface Texture {
  width: number;
  height: number;
  /** RGBA pixels of all frames below each other. */
  pixels: Buffer;
  frames: number;
  animation?: Array<[number, number]>;
}

export async function readTexture(
  path: string,
  description: { width: number; frames?: number; animation?: Array<[number, number]> },
): Promise<Texture> {
  const { data, info } = await sharp(path)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const frames = description.frames ?? 1;
  return {
    width: info.width,
    height: info.height / frames,
    pixels: data,
    frames,
    animation: description.animation,
  };
}

/** Glass and glowing parts: neither see-through nor solid. */
function isTranslucent({ pixels }: Texture): boolean {
  for (let at = 3; at < pixels.length; at += 4)
    if (pixels[at]! > 25 && pixels[at]! < 230) return true;
  return false;
}

interface OpenSheet {
  cell: number;
  used: number;
  pixels: Buffer;
}

/**
 * Collects textures into sheets. Each different texture is stored once, and
 * textures of one multiblock end up next to each other.
 */
export class TextureSheets {
  private readonly sheets: OpenSheet[] = [];
  private readonly sprites = new Map<string, MultiblockSprite>();

  add(texture: Texture): MultiblockSprite {
    if (texture.width !== texture.height)
      throw new Error(`A block texture is ${texture.width}×${texture.height}, not square`);
    const key = createHash('sha256')
      .update(JSON.stringify([texture.width, texture.frames, texture.animation]))
      .update(texture.pixels)
      .digest('hex');
    const known = this.sprites.get(key);
    if (known) return known;
    const { width: cell, frames } = texture;
    if (frames > CELLS) throw new Error(`A block texture has ${frames} frames`);
    let sheet = this.sheets.findIndex((open) => open.cell === cell && open.used + frames <= CELLS);
    if (sheet < 0) {
      sheet = this.sheets.length;
      this.sheets.push({ cell, used: 0, pixels: Buffer.alloc((cell * COLUMNS) ** 2 * 4) });
    }
    const target = this.sheets[sheet]!;
    const sprite: MultiblockSprite = {
      sheet,
      cell: target.used,
      frames,
      ...(texture.animation ? { animation: texture.animation } : {}),
      translucent: isTranslucent(texture),
    };
    const row = cell * 4;
    for (let frame = 0; frame < frames; frame++) {
      const at = target.used++;
      const left = (at % COLUMNS) * row;
      const top = Math.floor(at / COLUMNS) * cell;
      for (let y = 0; y < cell; y++)
        texture.pixels.copy(
          target.pixels,
          (top + y) * row * COLUMNS + left,
          (frame * cell + y) * row,
          (frame * cell + y + 1) * row,
        );
    }
    this.sprites.set(key, sprite);
    return sprite;
  }

  get count(): number {
    return this.sprites.size;
  }

  async write(
    store: (bytes: Buffer, extension: string) => Promise<Omit<TextureSheet, 'columns' | 'cell'>>,
  ): Promise<TextureSheet[]> {
    return Promise.all(
      this.sheets.map(async ({ cell, used, pixels }) => {
        const width = cell * COLUMNS;
        const height = Math.ceil(used / COLUMNS) * cell;
        const bytes = await sharp(pixels.subarray(0, width * height * 4), {
          raw: { width, height, channels: 4 },
        })
          .webp({ lossless: true, exact: true, effort: 6 })
          .toBuffer();
        return { ...(await store(bytes, 'webp')), columns: COLUMNS, cell };
      }),
    );
  }
}
