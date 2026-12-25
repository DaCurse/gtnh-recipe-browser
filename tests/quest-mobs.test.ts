import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  cornerNumbers,
  QUEST_MOBS_PART,
  TEXEL_STEPS,
  type MobBody,
  type MobModel,
  type QuestMobIndex,
} from '../src/lib/questbook/mobFormat';
import { decodeColumns, encodeColumns } from '../src/lib/dataset/store/columns';
import { findMob, type MobSource } from '../src/lib/questbook/mobs';
import { mobMatrix, placement, yawAt } from '../src/lib/questbook/mobView';
import {
  assertEnoughMobs,
  packModel,
  packQuestMobs,
  type RawMob,
} from '../tools/questbook/mobPack';
import { questMobs } from '../tools/questbook/mobs';

const pack = (bytes: Uint8Array) => deflateSync(bytes).toString('base64');
const task = (kind: string, target: string, data: object = {}) => ({
  'tasks:9': { '0:10': { 'taskID:8': `bq_standard:${kind}`, 'target:8': target, ...data } },
});

/** Two triangles of a quad, as Angelica makes them, or one triangle. */
function draw(corners: number[][], rest: object = {}) {
  const [a, b, c, d] = corners as [number[], number[], number[], number[]];
  const order = corners.length === 4 ? [a, b, d, b, c, d] : [a, b, c];
  return {
    others: [],
    corners: 3,
    blend: [770, 771] as [number, number],
    alpha: [516, 0.1] as [number, number],
    depth: [515, 1] as [number, number],
    cull: null,
    colors: true,
    mode: 0x2100,
    filter: 0x2600,
    texture: 0,
    repeats: false,
    values: pack(new Uint8Array(new Float32Array(order.flat()).buffer)),
    ...rest,
  };
}
const corner = (x: number, y: number, z: number, u = 0, v = 0) => [x, y, z, u, v, 1, 0.5, 0, 1];
const square = [corner(0, 0, 0), corner(1, 0, 0, 8), corner(1, 1, 0, 8, 4), corner(0, 1, 0, 0, 4)];
const texture = { width: 8, height: 4, pixels: pack(new Uint8Array(8 * 4 * 4).fill(200)) };
const recorded = (name: string, more: Partial<RawMob> = {}): RawMob => ({
  name,
  title: name.toLowerCase(),
  width: 0.5,
  height: 2,
  pitch: 15,
  half: false,
  textures: [texture],
  draws: [draw(square)],
  ...more,
});

describe('mobs that quests ask for', () => {
  it('lists each mob once, with the data that the quest book gives it', () => {
    const wither = { 'SkeletonType:1': 1 };
    const { mobs, tasks } = questMobs([
      task('hunt', 'Skeleton', { 'ignoreNBT:1': 1, 'targetNBT:10': {} }),
      task('hunt', 'Skeleton', { 'ignoreNBT:1': 0, 'targetNBT:10': wither }),
      task('hunt', 'Skeleton', { 'ignoreNBT:1': 1, 'targetNBT:10': wither }),
      task('meeting', 'Pech', { 'ignoreNBT:1': 1, 'targetNBT:10': { 'PechType:1': 2 } }),
      task('retrieval', 'Nothing'),
    ]);
    expect(mobs).toEqual([
      { name: 'Skeleton' },
      { name: 'Skeleton', nbt: wither },
      // A meeting shows data that it ignores, and a kill task doesn't.
      { name: 'Pech', nbt: { 'PechType:1': 2 } },
    ]);
    expect(tasks).toEqual([
      { type: 'hunt', name: 'Skeleton', mob: 0 },
      { type: 'hunt', name: 'Skeleton', conditions: '{"SkeletonType":1b}', mob: 1 },
      { type: 'meeting', name: 'Pech', mob: 2 },
    ]);
  });

  it('refuses tasks that the app cannot tell apart', () => {
    expect(() =>
      questMobs([
        task('meeting', 'Pech', { 'ignoreNBT:1': 1, 'targetNBT:10': { 'PechType:1': 1 } }),
        task('meeting', 'Pech', { 'ignoreNBT:1': 1, 'targetNBT:10': { 'PechType:1': 2 } }),
      ]),
    ).toThrow('look alike');
  });

  it('joins triangles to quads and draws with the same settings to one', () => {
    const model = packModel({
      textures: [texture, texture],
      draws: [
        draw(square),
        draw(square.slice(0, 3), { texture: 1 }),
        draw(square, { blend: [1, 1], repeats: true, filter: 0x2601 }),
      ],
    });
    expect(model.textures).toHaveLength(1);
    expect(model.draws).toEqual([
      { quads: 2, texture: 0, blend: [770, 771], alpha: [516, 0.1], depth: [515, 1] },
      {
        quads: 1,
        texture: 0,
        repeats: true,
        smooth: true,
        blend: [1, 1],
        alpha: [516, 0.1],
        depth: [515, 1],
      },
    ]);
    const numbers = [...cornerNumbers(model)];
    const row = (kind: number) => numbers.slice(kind * 12, kind * 12 + 12);
    expect(row(0).map((x) => x * model.step)).toEqual([0, 1, 1, 0, 0, 1, 1, 1, 0, 1, 1, 0]);
    expect(row(3).map((u) => u / TEXEL_STEPS)).toEqual([0, 8, 8, 0, 0, 8, 8, 8, 0, 8, 8, 0]);
    expect([0, 12, 24, 36].map((at) => model.colors[at])).toEqual([255, 128, 0, 255]);
  });

  it('comes back from the store as it was', () => {
    const model = packModel({ textures: [texture], draws: [draw(square)] });
    const goods = { ids: [], numbers: new Map<string, number>() };
    expect(decodeColumns(encodeColumns([model], goods), goods)).toEqual([model]);
  });

  it('keeps places of large mobs, also below zero', () => {
    const far = square.map(([x, ...rest]) => [x! * -100, ...rest]);
    const model = packModel({ textures: [texture], draws: [draw(far)] });
    const xs = [...cornerNumbers(model)].slice(0, 4).map((x) => x * model.step);
    expect(xs).toEqual([-0, -100, -100, -0].map((x) => x + 0));
  });

  it.each([
    ['others', { others: ['v_FogCoord'] }, 'v_FogCoord'],
    ['lines', { corners: 2 }, '2 corners'],
    ['another blending', { blend: [774, 768] }, 'blending 774,768'],
    ['another texture mode', { mode: 0x1e01 }, 'texture mode'],
  ])('refuses %s, which the app cannot draw', (_, change, message) => {
    expect(() => packModel({ textures: [texture], draws: [draw(square, change)] })).toThrow(
      message,
    );
  });

  it('leaves out tasks without a model and names those mobs', () => {
    const requests = questMobs([
      task('hunt', 'Broken', { 'ignoreNBT:1': 1 }),
      task('hunt', 'Cow', { 'ignoreNBT:1': 1 }),
      task('hunt', 'Gone', { 'ignoreNBT:1': 1 }),
    ]);
    const mobs = [
      recorded('Broken', { error: 'It fell over' }),
      recorded('Cow'),
      { name: 'Gone', missing: true as const },
    ];
    const recording = { schemaVersion: 1, version: '2.9.3', mobs };
    const { parts, problems, recorded: count } = packQuestMobs(requests, recording);
    expect(count).toBe(1);
    expect(problems.map(({ subject }) => subject)).toEqual(['Quest mob Broken', 'Quest mob Gone']);
    expect(parts.map(([key]) => key)).toEqual([QUEST_MOBS_PART, 'quest-mob:Cow']);
    expect(parts[0]![1]).toEqual({
      tasks: [
        { type: 'hunt', name: 'Cow', mob: 0 },
        { type: 'hunt', name: 'Gone', mob: 1 },
      ],
      mobs: [
        { title: 'cow', body: { width: 0.5, height: 2, pitch: 15, part: 'quest-mob:Cow' } },
        { title: 'Gone' },
      ],
    });
    const pack = { parts, problems, recorded: 9 };
    expect(() => assertEnoughMobs(pack, 10)).not.toThrow();
    expect(() => assertEnoughMobs(pack, 11)).toThrow('It fell over');
    expect(() => packQuestMobs(requests, { ...recording, mobs: mobs.slice(1) })).toThrow(
      'other mobs',
    );
  });
});

describe('the mob of a task', () => {
  const body: MobBody = { width: 0.6, height: 1.8, pitch: 15, part: 'quest-mob:Cow' };
  const index: QuestMobIndex = {
    tasks: [
      { type: 'hunt', name: 'Cow', mob: 0 },
      { type: 'hunt', name: 'Gone', mob: 1 },
    ],
    mobs: [{ title: 'Cow', body }, { title: 'Gone' }],
  };
  const model = { draws: [] } as unknown as MobModel;
  const read: string[] = [];
  const source = (parts: Record<string, unknown>): MobSource => ({
    optionalPart: <T>(key: string) => {
      read.push(key);
      return Promise.resolve(parts[key] as T | undefined);
    },
    mob: (name) =>
      name === 'Unseen' ? undefined : Promise.resolve({ title: `${name}!`, portrait: 'png' }),
  });
  const kill = (name: string, conditions?: string) => ({
    name,
    conditions,
    amount: 1,
    meet: false,
    lines: [],
  });
  const parts = { [QUEST_MOBS_PART]: index, 'quest-mob:Cow': model };

  it('has its model, and loads nothing else', async () => {
    read.length = 0;
    expect(await findMob(source(parts), kill('Cow'))).toMatchObject({
      title: 'Cow',
      figure: { body, model },
    });
    expect(read).toEqual([QUEST_MOBS_PART, 'quest-mob:Cow']);
  });

  it('is only a text if the game has no such mob', async () => {
    expect(await findMob(source(parts), kill('Gone'))).toMatchObject({
      title: 'Gone',
      textOnly: true,
    });
  });

  it.each([
    ['older versions', {}, kill('Cow')],
    ['mobs with other data', parts, kill('Cow', '{"Type":1b}')],
  ])('has a portrait in %s', async (_, available, wanted) => {
    const found = await findMob(source(available), wanted);
    expect(found?.title).toBe('Cow!');
    expect(found?.figure).toBeUndefined();
    expect(await found?.portrait()).toBe('png');
  });

  it('may be unknown', async () => {
    expect(await findMob(source({}), kill('Unseen'))).toBeUndefined();
  });

  it('stands where PanelEntityPreview puts it', () => {
    expect(placement({ width: 0.6, height: 1.8 }, 200)).toEqual({ x: 100, y: 48, scale: 17 });
    expect(placement({ width: 16, height: 8 }, 100)).toEqual({ x: 50, y: 45, scale: 3 });
    expect(placement({ width: 1, height: 1, half: true }, 200)).toEqual({
      x: 100,
      y: 40,
      scale: 16,
    });
  });

  it('turns once in 30 seconds, tilted towards the viewer', () => {
    expect([0, 7_500, 30_000].map(yawAt)).toEqual([0, 90, 0]);
    const at = (yaw: number, [x, y, z]: [number, number, number], pitch = 0) => {
      const m = mobMatrix({ ...body, height: 2, pitch }, 64, yaw);
      return [0, 1].map((row) => m[row]! * x + m[row + 4]! * y + m[row + 8]! * z + m[row + 12]!);
    };
    // 16 of the 32 GUI pixels to each side for a block, with the feet 16 below the middle.
    for (const [yaw, place, expected] of [
      [0, [1, 0, 0], [0.5, -0.5]],
      [0, [0, 2, 0], [0, 0.5]],
      [90, [0, 0, 1], [0.5, -0.5]],
    ] as Array<[number, [number, number, number], number[]]>)
      at(yaw, place).forEach((value, axis) => expect(value).toBeCloseTo(expected[axis]!));
    // The near side comes down.
    expect(at(0, [0, 0, 1], 15)[1]).toBeLessThan(-0.5);
  });
});
