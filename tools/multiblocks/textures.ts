import sharp from 'sharp';
import type {
  MultiblockFrames,
  MultiblockTextures,
  MultiblockSprite,
} from '../../src/lib/multiblocks/format';
import type { RawSprite } from './raw';

interface Texture {
  name: string;
  sprite: MultiblockSprite;
  /** Pixels of every frame, with what can't be seen as 0. */
  frames: number[][];
}

/** Some mods name pictures that a texture doesn't have. The game shows the one before instead. */
function existingFrames(
  animation: NonNullable<MultiblockSprite['animation']>,
  count: number,
): typeof animation {
  let shown = 0;
  return animation.map(([frame, ticks]) => {
    if (frame >= 0 && frame < count) shown = frame;
    return [shown, ticks];
  });
}

export async function readTexture(path: string, description: RawSprite): Promise<Texture> {
  const { data, info } = await sharp(path)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { name, frames = 1, animation } = description;
  const size = info.width;
  if (info.height !== size * frames)
    throw new Error(`The block texture ${name} is ${size}×${info.height / frames}, not square`);
  let translucent = false;
  const pixels = Array.from({ length: data.length / 4 }, (_, index) => {
    const color = data.readUInt32LE(index * 4);
    const alpha = color >>> 24;
    // Glass and glowing parts: neither see-through nor solid.
    if (alpha > 25 && alpha < 230) translucent = true;
    return alpha ? color : 0;
  });
  return {
    name,
    sprite: {
      size,
      translucent,
      ...(animation && frames > 1 ? { animation: existingFrames(animation, frames) } : {}),
    },
    frames: Array.from({ length: frames }, (_, frame) =>
      pixels.slice(frame * size * size, (frame + 1) * size * size),
    ),
  };
}

/** Every different texture once, ordered by name so that versions have them in the same order. */
export function joinTextures(textures: readonly Texture[]): {
  sprites: MultiblockSprite[];
  /** The number of each given texture in `sprites`. */
  numbers: number[];
  stills: MultiblockTextures;
  frames: MultiblockFrames;
} {
  const different = new Map<string, Texture>();
  const keys = textures.map(({ sprite, frames }) => JSON.stringify([sprite, frames]));
  for (const [index, texture] of textures.entries())
    if (!different.has(keys[index]!)) different.set(keys[index]!, texture);
  const sorted = [...different].sort(([, left], [, right]) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  );
  const places = new Map(sorted.map(([key], index) => [key, index]));
  return {
    sprites: sorted.map(([, { sprite }]) => sprite),
    numbers: keys.map((key) => places.get(key)!),
    stills: { pictures: sorted.map(([, { frames }]) => frames[0]!) },
    frames: {
      sprites: sorted.flatMap(([, { sprite, frames }], index) =>
        sprite.animation ? [{ sprite: index, frames }] : [],
      ),
    },
  };
}
