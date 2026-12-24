/** Decodes icon sheets away from the main thread. An export reads each of its sheets many times. */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { parentPort } from 'node:worker_threads';
import sharp from 'sharp';

// The cache belongs to the whole process, and loading sharp here turns it on again.
sharp.cache(false);

/** The hash of each cell, or all cells one after the other. Transparent pixels are 0. */
async function decode({ file, columns, sheetPixels, hashed }) {
  // Given a path, sharp keeps the file open, and Windows then can't delete it.
  const { data, info } = await sharp(await readFile(file))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.width !== sheetPixels || info.height !== sheetPixels)
    throw new Error(`${basename(file)} has an unexpected size`);
  const size = sheetPixels / columns;
  const aligned = data.byteOffset % 4 ? Uint8Array.from(data) : data;
  const pixels = new Uint32Array(aligned.buffer, aligned.byteOffset, sheetPixels ** 2);
  const cells = new Uint32Array(sheetPixels ** 2);
  let to = 0;
  for (let index = 0; index < columns ** 2; index++) {
    const start = Math.floor(index / columns) * size * sheetPixels + (index % columns) * size;
    for (let row = 0; row < size; row++) {
      const from = start + row * sheetPixels;
      for (let column = 0; column < size; column++, to++) {
        const pixel = pixels[from + column];
        if (pixel >>> 24) cells[to] = pixel;
      }
    }
  }
  if (!hashed) return { cells };
  const hashes = Array.from({ length: columns ** 2 }, (_, index) =>
    createHash('sha256')
      .update(cells.subarray(index * size ** 2, (index + 1) * size ** 2))
      .digest('base64'),
  );
  return { hashes };
}

parentPort.on('message', ({ id, ...request }) => {
  decode(request).then(
    (result) =>
      parentPort.postMessage({ id, ...result }, result.cells ? [result.cells.buffer] : []),
    (error) => parentPort.postMessage({ id, error }),
  );
});
