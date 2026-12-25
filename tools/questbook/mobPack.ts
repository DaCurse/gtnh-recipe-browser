/** Turns the recording of the mobs in quests into parts of a dataset. */
import { encode } from '@msgpack/msgpack';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { inflateSync } from 'node:zlib';
import {
  CORNER_NUMBERS,
  QUEST_MOBS_PART,
  TEXEL_STEPS,
  type MobDraw,
  type MobModel,
  type MobTexture,
  type QuestMob,
  type QuestMobIndex,
} from '../../src/lib/questbook/mobFormat';
import type { QuestMobRequest, QuestMobRequests } from './mobs';
import { questSnbt } from './source';

/** What `BrowserMobCapture.java` writes. Numbers are OpenGL's. */
interface RawDraw {
  /** Values of the game's drawing program that this format has no place for. */
  others: string[];
  corners: number;
  blend: [number, number] | null;
  alpha: [number, number] | null;
  depth: [number, number] | null;
  cull: [number, number] | null;
  /** All colors are drawn. */
  colors: boolean;
  /** How a texture is put on the color. */
  mode?: number;
  filter?: number;
  wrap?: [number, number];
  texture: number | null;
  repeats?: boolean;
  values: string;
}

export interface RawMob {
  name: string;
  nbt?: QuestMobRequest['nbt'];
  missing?: true;
  error?: string;
  title?: string;
  width?: number;
  height?: number;
  pitch?: number;
  half?: boolean;
  /** What changes while time goes by. */
  moves?: string | null;
  textures?: Array<{ width: number; height: number; pixels: string }>;
  draws?: RawDraw[];
}

export interface RawMobs {
  schemaVersion: number;
  version: string;
  mobs: RawMob[];
}

const MODULATE = 0x2100;
const NEAREST = 0x2600;
const LINEAR = 0x2601;
/** See-through, and light that is added: as it is, by opacity or by its own color. */
const BLENDS = new Set(['770,771', '1,771', '1,1', '770,1', '768,1']);
const LIMIT = 0x7fff;
/** Place, texture place and color. */
const VALUES = 9;
const FINEST_STEP = 1 / 2048;

const inflate = (packed: string) => new Uint8Array(inflateSync(Buffer.from(packed, 'base64')));

/** Fails for anything the app would draw differently from the game. */
function check(draw: RawDraw): void {
  const problems = [
    ...draw.others.map((name) => `it needs ${name}`),
    ...(draw.corners === 3 ? [] : [`its shapes have ${draw.corners} corners`]),
    ...(!draw.blend || BLENDS.has(draw.blend.join()) ? [] : [`blending ${draw.blend.join()}`]),
    ...(draw.colors ? [] : ['it leaves out colors']),
    ...(draw.texture === null || draw.mode === MODULATE ? [] : [`texture mode ${draw.mode}`]),
    ...(draw.texture === null || draw.filter === NEAREST || draw.filter === LINEAR
      ? []
      : [`texture filter ${draw.filter}`]),
  ];
  if (problems.length) throw new Error(`The app cannot draw this: ${problems.join(', ')}`);
}

/** Two triangles that Angelica made of a quad become a quad again. A single one ends in a point. */
function quadsOf(values: Float32Array): number[] {
  const corners: number[] = [];
  const same = (left: number, right: number) => {
    for (let at = 0; at < VALUES; at++)
      if (values[left * VALUES + at] !== values[right * VALUES + at]) return false;
    return true;
  };
  const count = values.length / VALUES;
  for (let first = 0; first < count; first += 3) {
    const next = first + 3;
    if (next < count && same(first + 1, next) && same(first + 2, next + 2)) {
      corners.push(first, first + 1, next + 1, first + 2);
      first = next;
    } else corners.push(first, first + 1, first + 2, first + 2);
  }
  return corners;
}

const settings = (draw: MobDraw) => JSON.stringify({ ...draw, quads: 0 });

export function packModel(mob: Pick<RawMob, 'textures' | 'draws'>): MobModel {
  const textures: MobTexture[] = [];
  const numbers = (mob.textures ?? []).map(({ width, height, pixels }) => {
    const texture = { width, height, pixels: [...inflate(pixels)] };
    if (texture.pixels.length !== width * height * 4)
      throw new Error('A texture has another size than it says');
    const known = textures.findIndex(
      (other) => other.width === width && isDeepStrictEqual(other.pixels, texture.pixels),
    );
    return known < 0 ? textures.push(texture) - 1 : known;
  });
  const draws: MobDraw[] = [];
  const corners: Array<{ values: Float32Array; at: number }> = [];
  let reach = 0;
  for (const raw of mob.draws ?? []) {
    check(raw);
    const values = new Float32Array(inflate(raw.values).buffer);
    const quads = quadsOf(values);
    const draw: MobDraw = {
      quads: quads.length / 4,
      ...(raw.texture === null ? {} : { texture: numbers[raw.texture]! }),
      ...(raw.repeats ? { repeats: true } : {}),
      ...(raw.filter === LINEAR ? { smooth: true } : {}),
      ...(raw.blend ? { blend: raw.blend } : {}),
      ...(raw.alpha ? { alpha: raw.alpha } : {}),
      ...(raw.depth ? { depth: raw.depth } : {}),
      ...(raw.cull ? { cull: raw.cull } : {}),
    };
    const last = draws.at(-1);
    if (last && settings(last) === settings(draw)) last.quads += draw.quads;
    else draws.push(draw);
    for (const corner of quads) {
      const at = corner * VALUES;
      corners.push({ values, at });
      for (let axis = 0; axis < 3; axis++) reach = Math.max(reach, Math.abs(values[at + axis]!));
    }
  }
  let step = FINEST_STEP;
  while (reach / step > LIMIT) step *= 2;
  const count = corners.length;
  const places = new Uint8Array(count * CORNER_NUMBERS * 2);
  const colors = new Uint8Array(count * 4);
  corners.forEach(({ values, at }, corner) => {
    for (let kind = 0; kind < CORNER_NUMBERS; kind++) {
      const value = values[at + kind]!;
      const number = Math.round(kind < 3 ? value / step : value * TEXEL_STEPS);
      if (!Number.isFinite(value) || Math.abs(number) > LIMIT)
        throw new Error(`A corner is out of reach: ${value}`);
      const index = kind * count + corner;
      places[index] = number & 0xff;
      places[count * CORNER_NUMBERS + index] = (number >> 8) & 0xff;
    }
    for (let channel = 0; channel < 4; channel++)
      colors[channel * count + corner] = Math.round(
        Math.max(0, Math.min(1, values[at + CORNER_NUMBERS + channel]!)) * 255,
      );
  });
  return { textures, draws, step, corners: [...places], colors: [...colors] };
}

/** A few mobs may fail on their own. More than that is a fault of the recorder. */
const ENOUGH = 0.9;

/** The same mob has the same key in every version, so its parts build on each other. */
function partKey({ name, nbt }: QuestMobRequest): string {
  const data = nbt && createHash('sha256').update(questSnbt(nbt)).digest('hex').slice(0, 8);
  return `quest-mob:${name}${data ? `:${data}` : ''}`;
}

export interface QuestMobPack {
  parts: Array<[key: string, value: unknown]>;
  /** Mobs without a model, with the reason. */
  problems: Array<{ subject: string; error: string }>;
  /** Mobs with a model. */
  recorded: number;
}

/**
 * The parts of all mobs. Tasks whose mob could not be recorded are left out, so that the app shows
 * its portrait.
 */
export function packQuestMobs(requests: QuestMobRequests, recording: RawMobs): QuestMobPack {
  const names = ({ name, nbt }: QuestMobRequest) => JSON.stringify([name, nbt ?? null]);
  if (
    recording.mobs.length !== requests.mobs.length ||
    recording.mobs.some((mob, index) => names(mob) !== names(requests.mobs[index]!))
  )
    throw new Error('The game recorded other mobs than the quests ask for');
  const problems: QuestMobPack['problems'] = [];
  const models: QuestMobPack['parts'] = [];
  const mobs: QuestMob[] = [];
  const places = new Map<number, number>();
  for (const [index, mob] of recording.mobs.entries()) {
    const fail = (error: string) => problems.push({ subject: `Quest mob ${mob.name}`, error });
    if (mob.missing) {
      fail('The game has no such mob, so its task only shows the name');
      places.set(index, mobs.push({ title: mob.name }) - 1);
      continue;
    }
    if (mob.error) {
      fail(mob.error);
      continue;
    }
    try {
      const model = packModel(mob);
      if (!model.draws.length) throw new Error('The quest book draws nothing');
      const part = partKey(mob);
      models.push([part, model]);
      const { title, width, height, pitch } = mob as Required<RawMob>;
      places.set(
        index,
        mobs.push({
          title,
          body: { width, height, pitch, ...(mob.half ? { half: true } : {}), part },
        }) - 1,
      );
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    }
  }
  const index: QuestMobIndex = {
    tasks: requests.tasks.flatMap((task) => {
      const mob = places.get(task.mob);
      return mob === undefined ? [] : [{ ...task, mob }];
    }),
    mobs,
  };
  return { parts: [[QUEST_MOBS_PART, index], ...models], problems, recorded: models.length };
}

/** Fails if the recorder lost many mobs, with what happened to the first of them. */
export function assertEnoughMobs({ recorded, problems }: QuestMobPack, requested: number): void {
  if (recorded >= requested * ENOUGH) return;
  const examples = problems.slice(0, 3).map(({ subject, error }) => `${subject}: ${error}`);
  throw new Error(
    `Only ${recorded} of ${requested} mobs of quests have a model.\n${examples.join('\n')}`,
  );
}

export const encodeParts = (parts: QuestMobPack['parts']): Uint8Array => encode(parts);
