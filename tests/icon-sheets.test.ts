import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readIconSheet, readSheetHashes } from '../tools/shared-store/sheets';

const COLUMNS = 16;
const SIZE = 64;
const WIDTH = COLUMNS * SIZE;

describe('icon sheets', () => {
  let folder: string;
  const save = async (name: string, pixels: Uint32Array, width: number) => {
    const raw = { width, height: pixels.length / width, channels: 4 as const };
    const file = join(folder, name);
    await sharp(new Uint8Array(pixels.buffer), { raw })
      .webp({ lossless: true, exact: true })
      .toFile(file);
    return file;
  };

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'icon-sheets-'));
  });
  afterAll(() => rm(folder, { recursive: true }));

  it('cuts every picture out and clears its invisible pixels', async () => {
    const pixels = new Uint32Array(WIDTH * WIDTH);
    // The second picture of the third row: one red pixel, one invisible blue one.
    const start = 2 * SIZE * WIDTH + SIZE;
    pixels[start + 5 * WIDTH + 7] = 0xff0000ff;
    pixels[start + 5 * WIDTH + 8] = 0x00ff0000;
    const file = await save('sheet.webp', pixels, WIDTH);

    const pictures = await readIconSheet(file, COLUMNS);
    const expected = new Uint32Array(SIZE * SIZE);
    expected[5 * SIZE + 7] = 0xff0000ff;
    expect(pictures).toHaveLength(COLUMNS ** 2);
    expect([...pictures[2 * COLUMNS + 1]!]).toEqual([...expected]);
    expect(pictures[0]!.every((pixel) => pixel === 0)).toBe(true);

    const hashes = await readSheetHashes(file, COLUMNS);
    expect(hashes).toEqual(
      pictures.map((picture) => createHash('sha256').update(picture).digest('base64')),
    );
  });

  it('rejects sheets of another size and goes on with others', async () => {
    const small = await save('small.webp', new Uint32Array(32 * 32), 32);
    await expect(readIconSheet(small, COLUMNS)).rejects.toThrow(
      'small.webp has an unexpected size',
    );
    await expect(readSheetHashes(join(folder, 'none.webp'), COLUMNS)).rejects.toThrow('ENOENT');
    const file = await save('empty.webp', new Uint32Array(WIDTH * WIDTH), WIDTH);
    expect(await readSheetHashes(file, COLUMNS)).toHaveLength(COLUMNS ** 2);
  });
});
