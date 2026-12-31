/** Enough materials for what their names start with to count as a form. */
const MATERIALS = Array.from(
  { length: 12 },
  (_, index) => `Filler${String.fromCharCode(65 + index)}`,
);

/**
 * The groups that the ore dictionary would have for some items, by names such as `crushedIron`.
 * Every form is also there for a dozen other materials, and every material as a dust.
 */
export function dictionary(...items: string[]): Record<string, string> {
  const names = new Map<string, string>();
  for (const item of items) {
    const [, form, material] = /^(?:i:)?([a-z]\w*?)([A-Z][a-z]+)$/.exec(item)!;
    for (const other of MATERIALS) names.set(`${form}${other}`, `${form}${other}`);
    names.set(`${form}${material}`, item);
    if (!names.has(`dust${material}`)) names.set(`dust${material}`, `dust${material}`);
  }
  for (const other of MATERIALS) names.set(`dust${other}`, `dust${other}`);
  return Object.fromEntries([...names].map(([name, item]) => [`o:${name}`, item]));
}
