/** Takes out of a page what it repeats. It looks and reads the same without. */

const SLOTS = ['slot-item', 'slot-fluid'];
const PATTERN = 'width="18" height="18" patternUnits="userSpaceOnUse"';

/** The backgrounds of slots, once for the whole page. It stays in the page next to the app. */
export const SLOT_DRAWINGS = `<svg width="0" height="0" style="position:absolute;image-rendering:pixelated" aria-hidden="true">${SLOTS.map(
  (name) =>
    `<pattern id="page-${name}" ${PATTERN}><image href="./assets/machine-ui/${name}.png" width="18" height="18"/></pattern>`,
).join('')}</svg>`;

const SLOT_IMAGE =
  /<image href="[^"]*\/(slot-\w+)\.png" x="(\d+)" y="(\d+)" width="18" height="18"><\/image>/g;
/** Slots without gaps between them, which machines draw one by one. */
const shareMachineSlots = (html: string) =>
  html.replace(
    /(<svg class="slot-surface[^>]*viewBox="0 0 (\d+) (\d+)"[^>]*>)((?:<image [^>]*><\/image>|<svg [^>]*><image [^>]*><\/image><\/svg>|<!---->|\s)+)(?=<\/svg>)/g,
    (drawing, start: string, width: string, height: string, content: string) => {
      const images = [...content.matchAll(SLOT_IMAGE)];
      const places = new Set(images.map(([, , x, y]) => `${x} ${y}`));
      const aligned = images.every(([, , x, y]) => Number(x) % 18 === 0 && Number(y) % 18 === 0);
      if (!aligned || places.size * 18 * 18 !== Number(width) * Number(height)) return drawing;
      const slots = `<rect width="${width}" height="${height}" fill="url(#page-${images[0]![1]})"></rect>`;
      return start + slots + content.replace(SLOT_IMAGE, '');
    },
  );

/** Every slot comes with a drawing of its own. */
export function shareSlotDrawings(html: string): string {
  const trimmed = shareMachineSlots(html).replace(
    /<defs><pattern [^>]*><image [^>]*\/(slot-\w+)\.png"[^>]*>(?:<\/image>)?<\/pattern><\/defs>(<rect [^>]*fill="url\(#)[^)]*/g,
    (_, name: string, rect: string) => `${rect}page-${name}`,
  );
  if (trimmed.includes('<pattern')) throw new Error('A slot has an unknown drawing');
  return trimmed;
}

/** Icon positions as the browser writes them, so that equal ones share a class. */
export const roundStyle = (style: string) =>
  style.replace(/\d+\.\d{4,}/g, (number) => String(Number(Number(number).toPrecision(6))));

/** Takes long fractions and what changes nothing out of the positions in machines. */
export const trimPositions = (html: string) =>
  html
    .replace(/ (?:style|viewBox)="[^"]*"/g, roundStyle)
    .replace(/ style="zoom: 1;(?: ([^"]*))?"/g, (_, rest?: string) =>
      rest ? ` style="${rest}"` : '',
    );

/** Moves the styles that many elements without a class have into a class. */
export function shareStyles(html: string, shared: string[]): string {
  return html.replace(
    / style="(overflow:hidden;image-rendering:pixelated;pointer-events:none)"/g,
    (_, style: string) => {
      if (!shared.includes(style)) shared.push(style);
      return ` class="s${shared.indexOf(style)}"`;
    },
  );
}
