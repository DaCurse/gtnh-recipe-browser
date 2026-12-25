import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { QuestMobTask } from '../../src/lib/questbook/mobFormat';
import { parseQuestJson, questSnbt, type NbtObject } from './source';

/** A mob to record, with the data that the quest book gives it. */
export interface QuestMobRequest {
  name: string;
  nbt?: NbtObject;
}

export interface QuestMobRequests {
  mobs: QuestMobRequest[];
  tasks: QuestMobTask[];
}

const isObject = (value: unknown): value is NbtObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The mobs in the kill and meeting tasks of quest files, each once. */
export function questMobs(quests: Iterable<NbtObject>): QuestMobRequests {
  const mobs = new Map<string, { number: number; request: QuestMobRequest }>();
  const tasks = new Map<string, QuestMobTask>();
  for (const quest of quests)
    for (const task of Object.values((quest['tasks:9'] ?? {}) as NbtObject).filter(isObject)) {
      const type = /^bq_standard:(hunt|meeting)$/.exec(String(task['taskID:8']))?.[1] as
        QuestMobTask['type'] | undefined;
      if (!type) continue;
      const name = String(task['target:8'] ?? '');
      const nbt = isObject(task['targetNBT:10']) ? task['targetNBT:10'] : undefined;
      const ignored = task['ignoreNBT:1'] === 1;
      // Only PanelTaskHunt leaves out the data that the task ignores.
      const shown = type === 'hunt' && ignored ? undefined : (nbt ?? {});
      const key = JSON.stringify([name, shown && questSnbt(shown)]);
      let mob = mobs.get(key);
      if (!mob)
        mobs.set(
          key,
          (mob = { number: mobs.size, request: { name, ...(shown ? { nbt: shown } : {}) } }),
        );
      const conditions = !ignored && nbt ? questSnbt(nbt) : undefined;
      const row = { type, name, ...(conditions ? { conditions } : {}), mob: mob.number };
      const id = JSON.stringify([type, name, conditions]);
      const known = tasks.get(id);
      if (known && known.mob !== row.mob)
        throw new Error(`Two ${type} tasks for ${name} look alike but show different mobs`);
      tasks.set(id, row);
    }
  return { mobs: [...mobs.values()].map(({ request }) => request), tasks: [...tasks.values()] };
}

/** The same for a folder of quest files. */
export async function questMobRequests(root: string): Promise<QuestMobRequests> {
  const files = (await readdir(root, { recursive: true }))
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => file.endsWith('.json'))
    .sort();
  const quests: NbtObject[] = [];
  for (const file of files) quests.push(parseQuestJson(await readFile(join(root, file), 'utf8')));
  const requests = questMobs(quests);
  if (!requests.mobs.length) throw new Error('The questbook asks for no mobs');
  return requests;
}
