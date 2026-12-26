import type { MobModel, QuestBody } from '../mobs/mobFormat';
import type { TaskMob } from './text';

export const QUEST_MOBS_PART = 'quest-mobs';

/** A mob that a task shows. */
export interface QuestMobTask {
  type: 'hunt' | 'meeting';
  /** The name the game registers the mob under. */
  name: string;
  /** NBT that the mob must have. */
  conditions?: string;
  /** Its place in the list of mobs. */
  mob: number;
}

export interface QuestMob {
  /** What the task calls it. */
  title: string;
  /** Missing if the game has no such mob, so that the task only has its text. */
  body?: QuestBody;
}

export interface QuestMobIndex {
  tasks: QuestMobTask[];
  mobs: QuestMob[];
}

/** What the quest book shows for a mob. */
export interface FoundMob {
  title: string;
  /** Recorded from the game. */
  figure?: { body: QuestBody; model: MobModel };
  /** The picture from Mob Info, which versions with models rarely have. */
  portrait: () => Promise<string | undefined>;
  /** The game has no such mob and shows only the text. */
  textOnly?: boolean;
}

/** The parts of a dataset that hold mobs. */
export interface MobSource {
  optionalPart: <T>(key: string) => Promise<T | undefined>;
  mob: (name: string) => Promise<{ title: string; portrait?: string } | undefined> | undefined;
}

/** The recording for a task, or nothing if there is none. */
export function recordedMob(
  index: QuestMobIndex | undefined,
  { meet, name, conditions }: Pick<TaskMob, 'meet' | 'name' | 'conditions'>,
): QuestMob | undefined {
  const type = meet ? 'meeting' : 'hunt';
  const task = index?.tasks.find(
    (other) => other.type === type && other.name === name && other.conditions === conditions,
  );
  return task && index?.mobs[task.mob];
}

/** The model of a task's mob, or else its portrait. Older datasets have only portraits. */
export async function findMob(source: MobSource, task: TaskMob): Promise<FoundMob | undefined> {
  const portrait = async () => (await source.mob(task.name))?.portrait;
  const recorded = recordedMob(await source.optionalPart<QuestMobIndex>(QUEST_MOBS_PART), task);
  if (!recorded) {
    const known = await source.mob(task.name);
    return known && { title: known.title, portrait: () => Promise.resolve(known.portrait) };
  }
  const { title, body } = recorded;
  if (!body) return { title, portrait, textOnly: true };
  const model = await source.optionalPart<MobModel>(body.part);
  return { title, portrait, ...(model ? { figure: { body, model } } : {}) };
}
