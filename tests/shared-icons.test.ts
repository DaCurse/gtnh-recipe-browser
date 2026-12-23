import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import {
  buildSharedIcons,
  canonicalSharedIconPixels,
  sharedIconPixelHash,
  type SharedIconOwner,
} from '../tools/pack-builder/sharedIcons';

const temporaryDirectories: string[] = [];
// libvips otherwise keeps source files open across fixture cleanup on Windows.
sharp.cache(false);

async function writeAtlas(
  directory: string,
  name: string,
  sprites: ReadonlyMap<number, Buffer>,
): Promise<string> {
  const size = Math.sqrt([...sprites.values()][0]!.length / 4);
  const width = 256 * size;
  const rowBytes = size * 4;
  const raw = Buffer.alloc(width * size * 4);
  for (const [iconId, pixels] of sprites)
    for (let row = 0; row < size; row++)
      pixels.copy(raw, (row * width + iconId * size) * 4, row * rowBytes, (row + 1) * rowBytes);
  const path = join(directory, `${name}.png`);
  await sharp(raw, { raw: { width, height: size, channels: 4 } })
    .png()
    .toFile(path);
  return path;
}

function sprite(red: number, transparentRgb = false, size = 32): Buffer {
  const pixels = Buffer.alloc(size * size * 4);
  for (let index = 0; index < pixels.length; index += 4) {
    pixels[index] = red;
    pixels[index + 1] = 32;
    pixels[index + 2] = 64;
    pixels[index + 3] = 255;
  }
  if (transparentRgb) {
    pixels[0] = 255;
    pixels[1] = 254;
    pixels[2] = 253;
    pixels[3] = 0;
  }
  return pixels;
}

function owners(...entries: Array<[string, number]>): SharedIconOwner[] {
  return entries.map(([id, iconId]) => ({ id, iconId }));
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('content-addressed shared icon pages', () => {
  it('deduplicates identical pixels and canonicalizes invisible RGB', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gtnh-shared-icons-test-'));
    temporaryDirectories.push(directory);
    const common = sprite(10, true);
    const invisibleRgb = sprite(10, true);
    invisibleRgb[0] = 1;
    invisibleRgb[1] = 2;
    invisibleRgb[2] = 3;
    const atlasPath = await writeAtlas(
      directory,
      'source',
      new Map([
        [0, common],
        [1, invisibleRgb],
        [2, sprite(20)],
      ]),
    );
    const result = await buildSharedIcons({
      atlasPath,
      owners: owners(['owner-a', 0], ['owner-b', 1], ['owner-c', 2]),
      outputDirectory: join(directory, 'pack'),
    });

    expect(result.assets).toMatchObject([{ iconCount: 2 }]);
    expect(result.slots.get('owner-a')).toEqual(result.slots.get('owner-b'));
    expect(result.slots.get('owner-a')?.spriteHash).toBe(
      sharedIconPixelHash(canonicalSharedIconPixels(common)),
    );
    expect(result.slots.get('owner-a')?.index).toBeLessThan(result.assets[0]?.iconCount ?? 0);
    expect(result.slots.get('owner-c')?.index).toBeLessThan(result.assets[0]?.iconCount ?? 0);
  });

  it('keeps the size of the icons of the game', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gtnh-shared-icons-test-'));
    temporaryDirectories.push(directory);
    const all = owners(...Array.from({ length: 200 }, (_, id): [string, number] => [`i${id}`, id]));
    const build = async (name: string, size: number) =>
      buildSharedIcons({
        atlasPath: await writeAtlas(
          directory,
          name,
          new Map(all.map(({ iconId }) => [iconId, sprite(iconId, false, size)] as const)),
        ),
        owners: all,
        outputDirectory: join(directory, 'pack'),
      });
    const small = await build('small', 32);
    const large = await build('large', 64);
    expect(small.assets[0]).toMatchObject({ spriteSize: 32, columns: 32, rows: 32 });
    expect(large.assets[0]).toMatchObject({ spriteSize: 64, columns: 16, rows: 16 });

    const { sheetId, index } = large.slots.get('i150')!;
    const cell = await sharp(join(directory, 'pack/assets/sha256', sheetId))
      .extract({ left: (index % 16) * 64, top: Math.floor(index / 16) * 64, width: 64, height: 64 })
      .ensureAlpha()
      .raw()
      .toBuffer();
    expect(cell.equals(sprite(150, false, 64))).toBe(true);
  });

  it('is independent of owner order and uses SHA-sorted new pages', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gtnh-shared-icons-test-'));
    temporaryDirectories.push(directory);
    const atlasPath = await writeAtlas(
      directory,
      'source',
      new Map([
        [0, sprite(10)],
        [1, sprite(20)],
        [2, sprite(30)],
      ]),
    );
    const first = await buildSharedIcons({
      atlasPath,
      owners: owners(['z-owner', 2], ['a-owner', 0], ['m-owner', 1]),
      outputDirectory: join(directory, 'first-pack'),
    });
    const second = await buildSharedIcons({
      atlasPath,
      owners: owners(['m-owner', 1], ['z-owner', 2], ['a-owner', 0]),
      outputDirectory: join(directory, 'second-pack'),
    });

    expect(second.assets).toEqual(
      first.assets.map((asset) => ({
        ...asset,
        url: asset.url,
      })),
    );
    expect([...second.slots.entries()]).toEqual([...first.slots.entries()]);
    expect(first.slots.get('a-owner')?.index).toBeLessThan(first.slots.get('m-owner')?.index ?? 0);
    expect(first.slots.get('m-owner')?.index).toBeLessThan(first.slots.get('z-owner')?.index ?? 0);
  });
});
