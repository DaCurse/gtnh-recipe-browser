/** Where icons are on a sheet. JavaScript, because the sheet worker starts without a TypeScript loader. */

/**
 * Pictures in rows of `columns` icons, with pixels in memory order (RGBA).
 * @typedef {{ pixels: Uint32Array, columns: number }} IconGrid
 */

/**
 * Copies one icon to another place. Fully transparent pixels become 0, because
 * their color can't be seen and some lossless WebP paths change it.
 * @param {number} size Width and height of an icon.
 * @param {IconGrid} from
 * @param {number} fromIndex
 * @param {IconGrid} to
 * @param {number} toIndex
 */
export function copyIcon(size, from, fromIndex, to, toIndex) {
  const source = startOf(size, from.columns, fromIndex);
  const target = startOf(size, to.columns, toIndex);
  for (let row = 0; row < size; row++) {
    const read = source + row * from.columns * size;
    const write = target + row * to.columns * size;
    for (let column = 0; column < size; column++) {
      const pixel = from.pixels[read + column];
      to.pixels[write + column] = pixel >>> 24 ? pixel : 0;
    }
  }
}

/**
 * @param {number} size
 * @param {number} columns
 * @param {number} index
 */
function startOf(size, columns, index) {
  return Math.floor(index / columns) * size * columns * size + (index % columns) * size;
}
