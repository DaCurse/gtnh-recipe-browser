interface Bounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The part of an RGBA picture that isn't fully transparent. */
export function visibleBounds(pixels: ArrayLike<number>, width: number, height: number): Bounds {
  let left = width,
    top = height,
    right = -1,
    bottom = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (!pixels[(y * width + x) * 4 + 3]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  return right < 0
    ? { left: 0, top: 0, width, height }
    : { left, top, width: right - left + 1, height: bottom - top + 1 };
}

/** Draws a base64 PNG without the empty space around it: portraits stand at the bottom of theirs. */
export function drawVisiblePart(canvas: HTMLCanvasElement, portrait: string) {
  const image = new Image();
  image.onload = () => {
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    const { left, top, width, height } = visibleBounds(data, image.width, image.height);
    canvas.width = width;
    canvas.height = height;
    context.drawImage(image, -left, -top);
  };
  image.src = `data:image/png;base64,${portrait}`;
}
