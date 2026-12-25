import { DatasetRepository } from '../../../src/lib/dataset/dataset';
import type { InfoMob, MobModel } from '../../../src/lib/mobs/mobFormat';
import { useMob } from '../../../src/lib/mobs/mobRenderer';
import { infoView, QUEST_HEIGHT, questView, type MobView } from '../../../src/lib/mobs/mobView';
import { findMob } from '../../../src/lib/questbook/mobs';

/** A mob in a quest's task, or one outfit of a mob in Mob Info, and what it looks at. */
type Request =
  | { task: { type: string; name: string; conditions?: string }; yaw: number }
  | { info: InfoMob; outfit: number; mouse: [number, number] };

declare global {
  var drawMob: typeof draw;
}

const version = new URLSearchParams(location.search).get('version') ?? undefined;
const repository = await DatasetRepository.load(version);

async function find(
  request: Request,
  { width, height }: HTMLCanvasElement,
): Promise<{ model: MobModel; view: MobView } | 'nothing' | undefined> {
  if ('info' in request) {
    const { info, outfit, mouse } = request;
    const part = info.parts[outfit];
    // The game shows an empty box.
    if (!part) return 'nothing';
    const model = await repository.optionalPart<MobModel>(part);
    return model && { model, view: infoView(info, mouse) };
  }
  const { name, conditions, type } = request.task;
  const meet = type === 'meeting';
  const found = await findMob(repository, { name, conditions, meet, amount: 1, lines: [] });
  if (!found?.figure) return undefined;
  const { body, model } = found.figure;
  const areaWidth = Math.round((width / height) * QUEST_HEIGHT);
  return { model, view: questView(body, areaWidth, request.yaw) };
}

/** The mob as the app draws it, or nothing if the dataset has no model of it. */
async function draw(
  request: Request,
  size: { width: number; height: number },
): Promise<string | undefined> {
  const canvas = Object.assign(document.createElement('canvas'), size);
  const found = await find(request, canvas);
  if (!found) return undefined;
  if (found === 'nothing') return canvas.toDataURL().split(',')[1];
  const mob = useMob(found.model);
  try {
    mob.draw(canvas, found.view);
  } finally {
    mob.stop();
  }
  return canvas.toDataURL().split(',')[1];
}

globalThis.drawMob = draw;
