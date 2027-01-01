import snapshot from '../generated/machine-ui.json';
import type { Ingredient, Recipe } from '../types';
export const machineUiTheme = snapshot.theme;

export const RECIPE_UI_SCALE = 48 / 18;

type UiPoint = [number, number];
export type UiGroup = 'itemInputs' | 'itemOutputs' | 'fluidInputs' | 'fluidOutputs';
export interface UiTexture {
  file: string;
  size: UiPoint;
  uv: [number, number, number, number];
}
export interface UiSlot {
  pos: UiPoint;
  overlay?: UiTexture;
}
export type ProgressDirection = 'RIGHT' | 'LEFT' | 'UP' | 'DOWN' | 'CIRCULAR_CW';
export interface UiWidget {
  opacity?: number;
  pos: UiPoint;
  size: UiPoint;
  texture: UiTexture;
  kind: string;
  filled?: UiTexture;
  direction?: ProgressDirection;
  progress?: Array<[number, number]>;
  imageSize?: number;
}
export interface MachineUiProfile {
  slotFrames?: boolean;
  id: string;
  name: string;
  frontend: string;
  size: UiPoint;
  itemInputs: UiSlot[];
  itemOutputs: UiSlot[];
  fluidInputs: UiSlot[];
  fluidOutputs: UiSlot[];
  widgets: UiWidget[];
  specialPos?: UiPoint;
}
export const UI_GROUPS: readonly UiGroup[] = [
  'itemInputs',
  'fluidInputs',
  'itemOutputs',
  'fluidOutputs',
];
const textures: UiTexture[] = snapshot.textures.map((uv) => ({
  file: snapshot.atlas.file,
  size: snapshot.atlas.size as UiPoint,
  uv: uv as UiTexture['uv'],
}));
function expandSlot(slot: { pos: number[]; overlay?: number }): UiSlot {
  return {
    pos: slot.pos as UiPoint,
    overlay: slot.overlay === undefined ? undefined : textures[slot.overlay],
  };
}
export const machineUiProfiles: MachineUiProfile[] = snapshot.maps.map((profile) => ({
  ...profile,
  size: profile.size as UiPoint,
  itemInputs: profile.itemInputs.map(expandSlot),
  itemOutputs: profile.itemOutputs.map(expandSlot),
  fluidInputs: profile.fluidInputs.map(expandSlot),
  fluidOutputs: profile.fluidOutputs.map(expandSlot),
  widgets: profile.widgets.map((widget) => ({
    ...widget,
    // Decorative source logos can extend below the NEI background. Keep them
    // inside the browser diagram without moving its functional widgets.
    pos: (widget.kind === 'Logo'
      ? widget.pos.map((coordinate, axis) =>
          Math.max(0, Math.min(coordinate, profile.size[axis]! - widget.size[axis]!)),
        )
      : widget.pos) as UiPoint,
    size: widget.size as UiPoint,
    texture: textures[widget.texture]!,
    filled: widget.filled === undefined ? undefined : textures[widget.filled],
    direction: widget.direction as ProgressDirection | undefined,
    progress: widget.progress as Array<[number, number]> | undefined,
  })),
  specialPos: profile.specialPos as UiPoint | undefined,
}));
export const defaultProgressWidget = machineUiProfiles
  .find((profile) => profile.id === 'gt.recipe.furnace')!
  .widgets.find((widget) => widget.kind === 'ProgressBar')!;
const byName = new Map<string, MachineUiProfile[]>();
const signatures = new Map<string, Set<string>>();
for (const profile of machineUiProfiles) {
  const group = byName.get(profile.name) ?? [];
  const known = signatures.get(profile.name) ?? new Set<string>();
  const { size, itemInputs, itemOutputs, fluidInputs, fluidOutputs, widgets, specialPos } = profile;
  const signature = JSON.stringify({
    size,
    itemInputs,
    itemOutputs,
    fluidInputs,
    fluidOutputs,
    widgets,
    specialPos,
  });
  if (!known.has(signature)) group.push(profile);
  known.add(signature);
  signatures.set(profile.name, known);
  byName.set(profile.name, group);
}
export function machineUiAsset(file: string): string {
  return `${import.meta.env.BASE_URL}assets/machine-ui/${file}`;
}
export function recipeUiIngredients(recipe: Recipe): Record<UiGroup, Ingredient[]> {
  return {
    itemInputs: recipe.inputs.filter((item) => item.kind !== 'fluid'),
    fluidInputs: recipe.inputs.filter((item) => item.kind === 'fluid'),
    itemOutputs: recipe.outputs.filter((item) => item.kind !== 'fluid'),
    fluidOutputs: recipe.outputs.filter((item) => item.kind === 'fluid'),
  };
}
const ASSEMBLY_LINES = new Set([
  'bw.recipe.cal',
  'gg.recipe.componentassemblyline',
  'gt.recipe.fakeAssemblylineProcess',
]);
/**
 * Which captured layouts each release shares, compared in GregTech's source. Machines whose
 * number of slots changed are left out by the slot check in `machineUiFor`.
 */
const sharedLayouts = new Map<string, (profile: MachineUiProfile) => boolean>([
  ['2.8.0', (profile) => ASSEMBLY_LINES.has(profile.id)],
  ['2.9.0-RC-2', (profile) => !profile.frontend.endsWith('.FuelFrontend')],
  [snapshot.gtnhVersion, () => true],
  ['2.9.1', () => true],
  ['2.9.2', () => true],
  ['2.9.3', () => true],
]);
/** Only use a captured layout when the release shares it and the source category agrees. */
export function machineUiFor(recipe: Recipe): MachineUiProfile | undefined {
  const isShared = sharedLayouts.get(recipe.gtnhVersion ?? '');
  if (!isShared || !recipe.typeId?.includes(':gregtech:')) return undefined;
  const ingredients = recipeUiIngredients(recipe);
  const matching = (byName.get(recipe.type) ?? []).filter((profile) =>
    UI_GROUPS.every((group) => {
      const slots = profile[group];
      const columns = new Set(slots.map((slot) => slot.pos[0])).size;
      const rows = new Set(slots.map((slot) => slot.pos[1])).size;
      return (
        new Set(slots.map((slot) => slot.pos.join(','))).size === slots.length &&
        columns === recipe.layout[group].columns &&
        rows === recipe.layout[group].rows &&
        ingredients[group].every(
          (item) =>
            Number.isInteger(item.slot ?? 0) &&
            (item.slot ?? 0) >= 0 &&
            (item.slot ?? 0) < slots.length,
        )
      );
    }),
  );
  // A display-name collision must never silently choose a different machine.
  return matching.length === 1 && isShared(matching[0]!) ? matching[0] : undefined;
}
/** The part of the page to draw. `trimmed` leaves out the empty space beside it. */
export function machineUiBounds(profile: MachineUiProfile, trimmed = false) {
  const rects = [
    ...UI_GROUPS.flatMap((group) =>
      profile[group].map((slot) => ({ pos: slot.pos, size: [18, 18] })),
    ),
    ...profile.widgets,
    ...(profile.specialPos ? [{ pos: profile.specialPos, size: [18, 18] }] : []),
  ];
  const lefts = rects.map((rect) => rect.pos[0]);
  const y = Math.min(0, ...rects.map((rect) => rect.pos[1]));
  const rights = rects.map((rect) => rect.pos[0]! + rect.size[0]!);
  const x = Math.min(...lefts, ...(trimmed ? [] : [0]));
  const right = Math.max(...rights, ...(trimmed ? [] : [profile.size[0]]));
  const bottom = Math.max(profile.size[1], ...rects.map((rect) => rect.pos[1]! + rect.size[1]!));
  return { x, y, width: right - x, height: bottom - y };
}
