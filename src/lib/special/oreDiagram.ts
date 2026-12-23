export type OrePoint = [number, number];
export interface OreComponent {
  id: string;
  amount?: number;
  info?: string;
  notes: string[];
}
export interface OreScene {
  slots: Array<{ key: string; index?: number; pos: OrePoint; size: number; notes: string[] }>;
  paths: Array<{ a: OrePoint; b: OrePoint; arrow: boolean }>;
  groups: Array<{ pos: OrePoint; components: OreComponent[]; notes: string[] }>;
  labels: Array<{ pos: OrePoint; id: string; notes: string[] }>;
  text?: Array<{ pos: OrePoint; text: string; colour: number; small: boolean; shadow: boolean }>;
}
/** Slots NEI Custom Diagram draws large. The capture reports 26 for every slot outside a group. */
const LARGE_SLOTS = new Set(['raw-ore', 'true-raw-ore', 'recipe-output']);
export function oreSlotSize(slot: OreScene['slots'][number]): number {
  return slot.size === 26 && !LARGE_SLOTS.has(slot.key) ? 18 : slot.size;
}
export function oreSceneBounds(scene: OreScene) {
  const points = [
    ...scene.slots.map((slot) => [
      slot.pos[0] + oreSlotSize(slot) / 2,
      slot.pos[1] + oreSlotSize(slot) / 2,
    ]),
    ...scene.labels.map((label) => [label.pos[0] + 9, label.pos[1] + 9]),
    ...(scene.text ?? []).map(({ pos, text, small }) => [
      pos[0] + text.length * (small ? 3 : 6),
      pos[1] + (small ? 5 : 9),
    ]),
    ...scene.paths.flatMap((path) => [path.a, path.b]),
  ];
  return {
    width: Math.max(166, ...points.map((point) => point[0]!)) + 2,
    height: Math.max(18, ...points.map((point) => point[1]!)) + 2,
  };
}
/** NEI Custom Diagram Draw.drawLine/drawArrowhead use filled pixel rectangles. */
export function oreLineRect(a: OrePoint, b: OrePoint) {
  return {
    x: Math.min(a[0], b[0]) - 1,
    y: Math.min(a[1], b[1]) - 1,
    width: Math.abs(a[0] - b[0]) + 2,
    height: Math.abs(a[1] - b[1]) + 2,
  };
}
export function oreArrowRects(a: OrePoint, b: OrePoint) {
  const dx = Math.sign(a[0] - b[0]),
    dy = Math.sign(a[1] - b[1]);
  return [0, 1, 2].map((i) =>
    oreLineRect(
      [b[0] + i * dx + i * dy, b[1] + i * dy + i * dx],
      [b[0] + i * dx - i * dy, b[1] + i * dy - i * dx],
    ),
  );
}
