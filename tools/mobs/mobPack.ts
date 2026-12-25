/** Turns the recording of the mobs in quests and Mob Info into parts of a dataset. */
import { encode } from '@msgpack/msgpack';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { InfoMob, MobModel, QuestBody } from '../../src/lib/mobs/mobFormat';
import { LOOKS, NECK_LOOKS } from '../../src/lib/mobs/mobFigure';
import { infoLook } from '../../src/lib/mobs/mobView';
import { QUEST_MOBS_PART, type QuestMob, type QuestMobIndex } from '../../src/lib/questbook/mobs';
import type { QuestMobRequest, QuestMobRequests } from '../questbook/mobs';
import { questSnbt } from '../questbook/source';
import { packModel, sameMob, type RawModel } from './mobModel';
import type { Look } from './mobMoves';

/** What `BrowserMobCapture.java` writes. */
interface RawMob extends RawModel {
  name: string;
  error?: string;
  /** What changes while time goes by. */
  changes?: string | null;
}

export interface RawQuestMob extends RawMob, Partial<Omit<QuestBody, 'half' | 'part'>> {
  nbt?: QuestMobRequest['nbt'];
  missing?: true;
  title?: string;
  half?: boolean;
}

export interface RawInfoMob extends RawMob, Partial<Omit<InfoMob, 'parts'>> {}

export interface RawMobs {
  schemaVersion: number;
  version: string;
  quests: RawQuestMob[];
  /** What the mobs of Mob Info look at in each pose, as `infoMouse` gives it. */
  infoMouse: Array<[left: number, above: number]>;
  infos: RawInfoMob[];
}

const SCHEMA = 2;
/** Radians. */
const SAME_ANGLE = 0.001;
/** A few mobs may fail on their own. More than that is a fault of the recorder. */
const ENOUGH = 0.9;

export interface MobPack {
  parts: Array<[key: string, value: unknown]>;
  /** How Mob Info shows each mob that has a model, by the name the game registers it under. */
  infos: Record<string, InfoMob>;
  /** Mobs without a model, with the reason. */
  problems: Array<{ subject: string; error: string }>;
  /** Mobs with a model. */
  recorded: { quests: number; infos: number };
}

/** The models, each once, however many mobs and screens show it. */
class Models {
  readonly parts: Array<[key: string, model: MobModel]> = [];

  /** The key of the part that has the model. The same mob has the same key in every version. */
  add(key: string, model: MobModel): string {
    const known = this.parts.find(([, other]) => {
      if (!sameMob(model, other)) return false;
      return !model.moves || isDeepStrictEqual(model.moves, other.moves);
    });
    if (known) return known[0];
    this.parts.push([key, model]);
    return key;
  }
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Fails if the recorder and the app don't mean the same poses. */
function looksOf(mouse: RawMobs['infoMouse']): Look[] {
  const looks = mouse.map((place) => infoLook(place));
  const same = [...LOOKS, ...NECK_LOOKS].every((look, pose) =>
    look.every((angle, axis) => Math.abs(angle - (looks[pose]?.[axis] ?? Infinity)) < SAME_ANGLE),
  );
  if (!same) throw new Error('The game recorded other poses than the app has');
  return looks;
}

function packInfos(
  { infos: mobs, infoMouse }: RawMobs,
  models: Models,
  fail: (name: string, error: string) => void,
) {
  const looks = looksOf(infoMouse);
  const infos: Record<string, InfoMob> = {};
  const failed = new Set<string>();
  for (const mob of mobs) {
    const { name } = mob;
    if (failed.has(name)) continue;
    try {
      if (mob.error) throw new Error(mob.error);
      const { width, height, bottom } = mob as Required<RawInfoMob>;
      const model = packModel(mob, looks);
      // Without a size the game puts a mob out of its box.
      if (!model.draws.length || !(width > 0 && height > 0)) {
        infos[name] = { width: 0, height: 0, bottom: 0, parts: [] };
        continue;
      }
      const known = infos[name];
      const part = models.add(`mob:${name}${known ? `:${known.parts.length}` : ''}`, model);
      if (!known) infos[name] = { width, height, bottom, parts: [part] };
      else known.parts.push(part);
    } catch (error) {
      failed.add(name);
      delete infos[name];
      fail(`Mob Info ${name}`, reason(error));
    }
  }
  return infos;
}

const names = ({ name, nbt }: QuestMobRequest) => JSON.stringify([name, nbt ?? null]);

/** Tasks whose mob could not be recorded are left out. */
function packQuests(
  { tasks }: QuestMobRequests,
  recorded: RawQuestMob[],
  models: Models,
  fail: (name: string, error: string) => void,
): QuestMobIndex {
  const mobs: QuestMob[] = [];
  const places = new Map<number, number>();
  for (const [index, mob] of recorded.entries()) {
    const { name, nbt } = mob;
    if (mob.missing) {
      fail(`Quest mob ${name}`, 'The game has no such mob, so its task only shows the name');
      places.set(index, mobs.push({ title: name }) - 1);
      continue;
    }
    try {
      if (mob.error) throw new Error(mob.error);
      const data = nbt && createHash('sha256').update(questSnbt(nbt)).digest('hex').slice(0, 8);
      const model = packModel(mob);
      if (!model.draws.length) throw new Error('The game draws nothing');
      const part = models.add(`mob:${name}:quest${data ? `:${data}` : ''}`, model);
      const { title, width, height, pitch, half } = mob as Required<RawQuestMob>;
      const body = { width, height, pitch, ...(half ? { half: true as const } : {}), part };
      places.set(index, mobs.push({ title, body }) - 1);
    } catch (error) {
      fail(`Quest mob ${name}`, reason(error));
    }
  }
  return {
    tasks: tasks.flatMap((task) => {
      const mob = places.get(task.mob);
      return mob === undefined ? [] : [{ ...task, mob }];
    }),
    mobs,
  };
}

/** The parts of all mobs. Those that could not be recorded are listed as problems. */
export function packMobs(requests: QuestMobRequests, recording: RawMobs): MobPack {
  if (recording.schemaVersion !== SCHEMA)
    throw new Error(`The mobs have the format ${recording.schemaVersion} instead of ${SCHEMA}`);
  const { quests } = recording;
  if (!isDeepStrictEqual(quests.map(names), requests.mobs.map(names)))
    throw new Error('The game recorded other mobs than the quests ask for');
  const problems: MobPack['problems'] = [];
  const fail = (subject: string, error: string) => problems.push({ subject, error });
  const models = new Models();
  const shown = packInfos(recording, models, fail);
  const index = packQuests(requests, quests, models, fail);
  return {
    parts: [[QUEST_MOBS_PART, index], ...models.parts],
    infos: shown,
    problems,
    recorded: {
      quests: index.mobs.filter(({ body }) => body).length,
      infos: Object.keys(shown).length,
    },
  };
}

/** Fails if the recorder lost many mobs, with what happened to the first of them. */
export function assertEnoughMobs({ recorded, problems }: MobPack, recording: RawMobs): void {
  const wanted = {
    quests: recording.quests.length,
    infos: new Set(recording.infos.map(({ name }) => name)).size,
  };
  if (!wanted.infos) throw new Error('The game recorded no mobs of Mob Info');
  if (recorded.quests >= wanted.quests * ENOUGH && recorded.infos >= wanted.infos * ENOUGH) return;
  const examples = problems.slice(0, 3).map(({ subject, error }) => `${subject}: ${error}`);
  throw new Error(
    `Only ${recorded.quests} of ${wanted.quests} mobs of quests and ${recorded.infos} of ` +
      `${wanted.infos} of Mob Info have a model.\n${examples.join('\n')}`,
  );
}

export const encodeParts = (parts: MobPack['parts']): Uint8Array => encode(parts);
