import { DatasetRepository } from '../../../src/lib/dataset/dataset';
import { findMob } from '../../../src/lib/questbook/mobs';
import { useMob } from '../../../src/lib/questbook/mobRenderer';

declare global {
  var drawQuestMob: typeof draw;
}

const version = new URLSearchParams(location.search).get('version') ?? undefined;
const repository = await DatasetRepository.load(version);

/** The mob of a task as the app draws it, or nothing if the dataset has no model of it. */
async function draw(
  task: { type: string; name: string; conditions?: string },
  { width, height, yaw }: { width: number; height: number; yaw: number },
): Promise<string | undefined> {
  const { name, conditions } = task;
  const meet = task.type === 'meeting';
  const found = await findMob(repository, { name, conditions, meet, amount: 1, lines: [] });
  if (!found?.figure) return undefined;
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const { body, model } = found.figure;
  const mob = useMob(model);
  try {
    mob.draw(canvas, body, yaw);
  } finally {
    mob.stop();
  }
  return canvas.toDataURL().split(',')[1];
}

globalThis.drawQuestMob = draw;
