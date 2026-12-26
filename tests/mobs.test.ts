import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { figureOf } from '../src/lib/mobs/mobFigure';
import { paint } from '../src/lib/mobs/mobPainter';
import { numbersOf, TEXEL_STEPS, type MobModel, type QuestBody } from '../src/lib/mobs/mobFormat';
import {
  infoLook,
  infoMouse,
  infoPlace,
  infoView,
  questPlace,
  questView,
  yawAt,
} from '../src/lib/mobs/mobView';
import { decodeColumns, encodeColumns } from '../src/lib/dataset/store/columns';
import {
  findMob,
  QUEST_MOBS_PART,
  type MobSource,
  type QuestMobIndex,
} from '../src/lib/questbook/mobs';
import { withConstants } from '../src/lib/webgl/context';
import { packModel } from '../tools/mobs/mobModel';
import {
  assertEnoughMobs,
  packMobs,
  type RawInfoMob,
  type RawQuestMob,
} from '../tools/mobs/mobPack';
import { questMobs } from '../tools/questbook/mobs';

/** What the mobs of Mob Info look at in the recorded poses, and last two places in between. */
const FAR = 1e6;
const NECK = 40 * Math.tan(1);
const MOUSE: Array<[left: number, above: number]> = [
  ...[-FAR, 0, FAR].flatMap((above) =>
    [-FAR, 0, FAR].map((left): [number, number] => [left, above]),
  ),
  ...[-FAR, 0, FAR].flatMap((above) =>
    [-NECK, NECK].map((left): [number, number] => [left, above]),
  ),
  [95, -60] as [number, number],
  [-30, 18] as [number, number],
].filter(([left, above]) => left || above);

const pack = (bytes: Uint8Array) => deflateSync(bytes).toString('base64');
const floats = (values: number[]) => pack(new Uint8Array(new Float32Array(values).buffer));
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
    lit: true,
    mode: 0x2100,
    filter: 0x2600,
    texture: 0,
    repeats: false,
    values: floats(order.flat()),
    ...rest,
  };
}
/** Place, texture place, color without light, and the direction that the quad below faces. */
const corner = (x: number, y: number, z: number, u = 0, v = 0) => [
  ...[x, y, z, u, v],
  ...[1, 0.5, 0, 1],
  ...[0, 0, 1],
];
const square = [corner(0, 0, 0), corner(1, 0, 0, 8), corner(1, 1, 0, 8, 4), corner(0, 1, 0, 0, 4)];
const texture = { width: 8, height: 4, pixels: pack(new Uint8Array(8 * 4 * 4).fill(200)) };
const recorded = (name: string, more: Partial<RawQuestMob> = {}): RawQuestMob => ({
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
const shown = (name: string, more: Partial<RawInfoMob> = {}): RawInfoMob => ({
  name,
  width: 20,
  height: 40,
  bottom: 50,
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
        draw(square, { blend: null, lit: false }),
      ],
    });
    expect(model.textures).toHaveLength(1);
    expect(model.draws).toEqual([
      { quads: 2, lit: true, texture: 0, blend: [770, 771], alpha: [516, 0.1], depth: [515, 1] },
      {
        quads: 1,
        lit: true,
        texture: 0,
        repeats: true,
        smooth: true,
        blend: [1, 1],
        alpha: [516, 0.1],
        depth: [515, 1],
      },
      { quads: 1, texture: 0, alpha: [516, 0.1], depth: [515, 1] },
    ]);
    const numbers = [...numbersOf(model.corners)];
    const row = (kind: number) => numbers.slice(kind * 16, kind * 16 + 12);
    expect(row(0).map((x) => x * model.step)).toEqual([0, 1, 1, 0, 0, 1, 1, 1, 0, 1, 1, 0]);
    expect(row(3).map((u) => u / TEXEL_STEPS)).toEqual([0, 8, 8, 0, 0, 8, 8, 8, 0, 8, 8, 0]);
    expect([0, 16, 32, 48].map((at) => model.colors[at])).toEqual([255, 128, 0, 255]);
  });

  it('comes back from the store as it was', () => {
    const model = packModel({ textures: [texture], draws: [draw(square)] });
    expect(model.normals).toBeUndefined();
    const goods = { ids: [], numbers: new Map<string, number>() };
    expect(decodeColumns(encodeColumns([model], goods), goods)).toEqual([model]);
  });

  it('keeps places of large mobs, also below zero', () => {
    const far = square.map(([x, ...rest]) => [x! * -100, ...rest]);
    const model = packModel({ textures: [texture], draws: [draw(far)] });
    const xs = [...numbersOf(model.corners)].slice(0, 4).map((x) => x * model.step);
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
    const quests = [
      recorded('Broken', { error: 'It fell over' }),
      recorded('Cow'),
      { name: 'Gone', missing: true as const },
    ];
    const infos = [shown('Pig', { error: 'It ran away' }), shown('Cow')];
    const recording = { schemaVersion: 2, version: '2.9.3', quests, infoMouse: MOUSE, infos };
    const packed = packMobs(requests, recording);
    expect(packed.recorded).toEqual({ quests: 1, infos: 1 });
    expect(packed.problems.map(({ subject }) => subject)).toEqual([
      'Mob Info Pig',
      'Quest mob Broken',
      'Quest mob Gone',
    ]);
    // Both screens show the same cow.
    expect(packed.parts.map(([key]) => key)).toEqual([QUEST_MOBS_PART, 'mob:Cow']);
    expect(packed.parts[0]![1]).toEqual({
      tasks: [
        { type: 'hunt', name: 'Cow', mob: 0 },
        { type: 'hunt', name: 'Gone', mob: 1 },
      ],
      mobs: [
        { title: 'cow', body: { width: 0.5, height: 2, pitch: 15, part: 'mob:Cow' } },
        { title: 'Gone' },
      ],
    });
    expect(packed.infos).toEqual({
      Cow: { width: 20, height: 40, bottom: 50, parts: ['mob:Cow'] },
    });
    expect(() => assertEnoughMobs(packed, recording)).toThrow('It ran away');
    const enough = { ...packed, recorded: { quests: 3, infos: 2 } };
    expect(() => assertEnoughMobs(enough, recording)).not.toThrow();
    expect(() => assertEnoughMobs(packed, { ...recording, infos: [] })).toThrow('no mobs');
    expect(() => packMobs(requests, { ...recording, quests: quests.slice(1) })).toThrow(
      'other mobs',
    );
    expect(() => packMobs(requests, { ...recording, schemaVersion: 1 })).toThrow('format 1');
    expect(() => packMobs(requests, { ...recording, infoMouse: MOUSE.slice(1) })).toThrow(
      'other poses',
    );
  });

  it('leaves the box empty where the game does', () => {
    const infos = [shown('Swarm', { draws: [] }), shown('Portal', { width: -(2 ** 31) })];
    const recording = { schemaVersion: 2, version: '2.9.3', quests: [], infoMouse: MOUSE, infos };
    const packed = packMobs(questMobs([]), recording);
    const nothing = { width: 0, height: 0, bottom: 0, parts: [] };
    expect(packed.infos).toEqual({ Swarm: nothing, Portal: nothing });
    expect(packed.problems).toEqual([]);
    expect(packed.parts).toHaveLength(1);
  });

  it('keeps mobs apart that look different, and all outfits of one', () => {
    const requests = questMobs([task('hunt', 'Cow', { 'ignoreNBT:1': 1 })]);
    const small = square.map(([x, ...rest]) => [x! / 2, ...rest]);
    const infos = [
      shown('Cow', { draws: [draw(small)] }),
      shown('Guard'),
      shown('Guard', { draws: [draw(small, { blend: null, lit: false })] }),
      shown('Shown twice', { draws: [draw(small)] }),
    ];
    const recording = {
      schemaVersion: 2,
      version: '2.9.3',
      quests: [recorded('Cow')],
      infoMouse: MOUSE,
      infos,
    };
    const packed = packMobs(requests, recording);
    expect(packed.infos['Guard']!.parts).toEqual(['mob:Guard', 'mob:Guard:1']);
    expect(packed.infos['Shown twice']!.parts).toEqual(['mob:Cow']);
    // The quest shows a larger cow, which is like the guard.
    expect((packed.parts[0]![1] as QuestMobIndex).mobs[0]!.body!.part).toBe('mob:Guard');
    expect(packed.parts).toHaveLength(4);
  });
});

describe('a mob that looks around', () => {
  type Move = (place: number[], turn: number, tilt: number) => number[];
  /** Turns to the side and nods around a neck at 1 block. */
  const nod: Move = ([x, y, z], yaw, pitch) => {
    const up = (y! - 1) * Math.cos(pitch) - z! * Math.sin(pitch);
    const out = (y! - 1) * Math.sin(pitch) + z! * Math.cos(pitch);
    return [
      x! * Math.cos(yaw) + out * Math.sin(yaw),
      1 + up,
      out * Math.cos(yaw) - x! * Math.sin(yaw),
    ];
  };
  const head = square.map(([x, y, , ...rest]) => [x!, y! + 1, 0.5, ...rest]);
  const top = square.map(([x, y, , ...rest]) => [x!, 2, y! - 0.5, ...rest]);
  /** The corners of a quad in the order of `draw`. */
  const triangles = (quad: number[][]) => [0, 1, 3, 1, 2, 3].map((at) => quad[at]!);
  /** A body that stands still, and quads that move. */
  const turning = (move: Move, quads = [head]) => {
    const corners = quads.flatMap(triangles);
    const numbers = Int32Array.from(corners, (_, index) => index);
    const places = MOUSE.flatMap((place) =>
      corners.flatMap((corner) => move(corner, ...infoLook(place))),
    );
    return packModel(
      {
        textures: [texture],
        draws: [draw(square), draw(head, { values: floats(corners.flat()) })],
        moves: [
          { corners: floats([]), places: floats([]) },
          { corners: pack(new Uint8Array(numbers.buffer)), places: floats(places) },
        ],
      },
      MOUSE.map((place) => infoLook(place)),
    );
  };
  const mob = { width: 20, height: 40, bottom: 50, parts: [] };
  /** Fails unless the first of the moving quads is where the game has it. */
  const expectPlaces = (model: MobModel, move: Move, place: [number, number]) => {
    const look = infoLook(place);
    expect(infoView(mob, place).look).toEqual(look);
    const posed = figureOf(model).pose(look);
    // The body.
    expect([...posed.slice(0, 3)]).toEqual([0, 0, 0]);
    for (const [corner, at] of [0, 1, 4, 5].entries())
      move(triangles(head)[at]!, ...look).forEach((value, axis) =>
        expect(posed[(4 + corner) * 6 + axis]).toBeCloseTo(value, 2),
      );
    return posed;
  };
  const PLACES = [...MOUSE.slice(-3), MOUSE[0]!, [0, 0], [75, -8]] as Array<[number, number]>;

  it('has a body that stands still and a head that moves in one piece', () => {
    const model = turning(nod);
    expect(model.moves!.parts).toEqual([0, 1]);
    expect(model.moves!.uneven).toBeUndefined();
    expect(numbersOf(model.moves!.poses)).toHaveLength(8 * 12);
    const goods = { ids: [], numbers: new Map<string, number>() };
    expect(decodeColumns(encodeColumns([model], goods), goods)).toEqual([model]);
  });

  it.each(PLACES)('looks at a mouse %i to the left and %i above as in the game', (...place) => {
    const posed = expectPlaces(turning(nod), nod, place);
    // The light goes by the turned head.
    const [x, y, z] = nod([0, 1, 1], ...infoLook(place));
    [x!, y! - 1, z!].forEach((value, axis) =>
      expect(posed[4 * 6 + 3 + axis]).toBeCloseTo(value, 2),
    );
  });

  it('stops turning a neck where the game does', () => {
    const limit = Math.PI / 9;
    const neck: Move = (place, turn, tilt) =>
      nod(place, Math.max(-limit, Math.min(limit, turn)), tilt);
    const model = turning(neck);
    expect(model.moves!.uneven).toBe(true);
    for (const place of PLACES) expectPlaces(model, neck, place);
  });

  it('turns heads that are stretched', () => {
    const wide: Move = ([left, ...rest], turn, tilt) => {
      const [x, y, z] = nod([left! / 1.2, ...rest], turn, tilt);
      return [x! * 1.2, y!, z!];
    };
    const model = turning(wide, [head, top]);
    expect(model.moves!.parts).toEqual([0, 1, 1]);
    for (const place of PLACES) expectPlaces(model, wide, place);
    // One side alone doesn't say how it goes on.
    expect(() => turning(wide)).toThrow('changes its shape');
  });

  it('refuses a mob that does something else between the poses', () => {
    const jumps: Move = (place, turn, tilt) =>
      nod(place, turn, Math.abs(tilt) > 0.5 || !tilt ? tilt : 0);
    expect(() => turning(jumps)).toThrow('in another way than the app');
  });

  it('stands in the box of Mob Info as MobUtils puts it', () => {
    // 40 of 40 pixels high, with the feet where the game measured them.
    expect(infoPlace(mob)).toEqual({ x: 31, y: 54, scale: 20 });
    expect(infoPlace(mob, 1.5)).toEqual({ x: 31, y: 54, scale: 30 });
    // Wide, and with its lowest point 4 pixels below the feet.
    expect(infoPlace({ width: 76, height: 20, bottom: 54 })).toEqual({ x: 31, y: 52, scale: 10 });
    expect(infoMouse(31, 25)).toEqual([0, 0]);
    const { matrix } = infoView(mob, [0, 0]);
    // The feet, from the middle of a box of 46 x 52 pixels at 8, 8.
    expect(matrix[12]).toBeCloseTo((31 - 8) / 23 - 1);
    expect(matrix[13]).toBeCloseTo(1 - (54 - 8) / 26);
  });

  it('is lit from the same side of the screen wherever it looks', () => {
    const light = (place: [number, number]) => infoView(mob, place).lights[0];
    const [x, y, z] = light([0, 0]);
    expect(Math.hypot(x, y, z)).toBeCloseTo(1);
    // Its left side comes to the front when it looks to the right.
    expect(light([1e6, 0])[1]).toBeCloseTo(y);
    expect(light([1e6, 0])[0]).not.toBeCloseTo(x);
    expect(questView({ width: 1, height: 1, pitch: 15, part: '' }, 200, 0).lights).toEqual(
      questView({ width: 1, height: 1, pitch: 15, part: '' }, 200, 90).lights,
    );
  });
});

describe('the mob of a task', () => {
  const body: QuestBody = { width: 0.6, height: 1.8, pitch: 15, part: 'mob:Cow' };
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
  const parts = { [QUEST_MOBS_PART]: index, 'mob:Cow': model };

  it('has its model, and loads nothing else', async () => {
    read.length = 0;
    expect(await findMob(source(parts), kill('Cow'))).toMatchObject({
      title: 'Cow',
      figure: { body, model },
    });
    expect(read).toEqual([QUEST_MOBS_PART, 'mob:Cow']);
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
    expect(questPlace({ width: 0.6, height: 1.8 }, 200)).toEqual({ x: 100, y: 48, scale: 17 });
    expect(questPlace({ width: 16, height: 8 }, 100)).toEqual({ x: 50, y: 45, scale: 3 });
    expect(questPlace({ width: 1, height: 1, half: true }, 200)).toEqual({
      x: 100,
      y: 40,
      scale: 16,
    });
  });

  it('turns once in 30 seconds, tilted towards the viewer', () => {
    expect([0, 7_500, 30_000].map(yawAt)).toEqual([0, 90, 0]);
    const at = (yaw: number, [x, y, z]: [number, number, number], pitch = 0) => {
      const m = questView({ ...body, height: 2, pitch }, 64, yaw).matrix;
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

describe('a mob without a graphics card', () => {
  const flat = [0, 0, 1] as [number, number, number];
  /** The screen shows 0 to 8 blocks in both directions, and what has a larger z is in front. */
  const view = {
    matrix: Float32Array.from([0.25, 0, 0, 0, 0, 0.25, 0, 0, 0, 0, -0.1, 0, -1, -1, 0, 1]),
    lights: [flat, flat] as [typeof flat, typeof flat],
  };
  type Quad = { from: number; to: number; z: number; color: number[] };
  const model = (quads: Quad[], draws: MobModel['draws']): MobModel => {
    const corners = quads.flatMap(({ from, to, z, color }) =>
      [
        [from, from],
        [to, from],
        [to, to],
        [from, to],
      ].map(([x, y]) => ({ place: [x!, y!, z, 0, 0], color })),
    );
    const numbers = [0, 1, 2, 3, 4].flatMap((axis) => corners.map(({ place }) => place[axis]!));
    return {
      textures: [],
      draws,
      step: 1,
      corners: [...numbers.map((value) => value & 255), ...numbers.map((value) => value >> 8)],
      colors: [0, 1, 2, 3].flatMap((channel) => corners.map(({ color }) => color[channel]!)),
    };
  };
  const RED = [255, 0, 0, 255];
  const BLUE = [0, 0, 255, 255];
  const LEQUAL: [number, number] = [0x203, 1];
  const pixel = (painting: ReturnType<typeof paint>, x: number, y: number) => {
    const { left, top, width, pixels } = painting!;
    const at = ((y - top) * width + (x - left)) * 4;
    return [...pixels.subarray(at, at + 4)];
  };

  it('covers only the area that the mob fills', () => {
    const quads = [{ from: 2, to: 6, z: 0, color: RED }];
    const painting = paint(model(quads, [{ quads: 1 }]), view, 8, 8)!;
    expect(painting).toMatchObject({ left: 2, top: 2, width: 4, height: 4 });
    expect(new Set(painting.pixels)).toEqual(new Set([255, 0]));
    expect(paint(model([{ ...quads[0]!, from: 9, to: 12 }], [{ quads: 1 }]), view, 8, 8)).toBe(
      undefined,
    );
  });

  it('keeps what is in front, whatever is drawn first', () => {
    const quads = [
      { from: 2, to: 6, z: 2, color: RED },
      { from: 0, to: 8, z: 1, color: BLUE },
    ];
    const painting = paint(model(quads, [{ quads: 2, depth: LEQUAL }]), view, 8, 8);
    expect(pixel(painting, 4, 4)).toEqual(RED);
    expect(pixel(painting, 0, 0)).toEqual(BLUE);
  });

  it('mixes, adds and leaves out colors as the game does', () => {
    const quads = [
      { from: 0, to: 8, z: 0, color: BLUE },
      { from: 0, to: 4, z: 0, color: [255, 0, 0, 51] },
      { from: 4, to: 8, z: 0, color: [255, 0, 0, 51] },
      { from: 0, to: 8, z: 0, color: [0, 255, 0, 20] },
    ];
    const painting = paint(
      model(quads, [
        { quads: 1 },
        { quads: 1, blend: [0x302, 0x303] },
        { quads: 1, blend: [1, 1] },
        { quads: 1, alpha: [0x204, 0.1] },
      ]),
      view,
      8,
      8,
    );
    // The screen has its rows from the top.
    expect(pixel(painting, 1, 6)).toEqual([51, 0, 204, 255]);
    expect(pixel(painting, 6, 1)).toEqual([255, 0, 255, 255]);
    expect(pixel(painting, 1, 1)).toEqual(BLUE);
  });

  it('draws every pixel of a see-through quad once', () => {
    const quads = [
      { from: 0, to: 8, z: 0, color: BLUE },
      { from: 0, to: 8, z: 1, color: [255, 0, 0, 51] },
    ];
    const draws = [{ quads: 1 }, { quads: 1, blend: [0x302, 0x303] as [number, number] }];
    const { pixels } = paint(model(quads, draws), view, 8, 8)!;
    for (let at = 0; at < pixels.length; at += 4)
      expect([...pixels.subarray(at, at + 4)]).toEqual([51, 0, 204, 255]);
  });

  it('leaves the page alone where the strength of a color is 0', () => {
    const quads = [{ from: 0, to: 8, z: 0, color: RED }];
    const draws = [{ quads: 1, blend: [0x8003, 0x8004] as [number, number], strength: 0 }];
    expect(new Set(paint(model(quads, draws), view, 8, 8)!.pixels)).toEqual(new Set([0]));
  });

  it('blends the texels of a smooth texture', () => {
    const quads = [{ from: 0, to: 8, z: 0, color: [255, 255, 255, 255] }];
    const drawn = (smooth?: true) => {
      const plain = model(quads, [{ quads: 1, texture: 0, smooth }]);
      const [u, count] = [3 * 4, plain.corners.length / 2];
      // From the left to the right edge of two texels, in sixteenths.
      [0, 32, 32, 0].forEach((place, corner) => (plain.corners[u + corner] = place));
      expect(count).toBe(20);
      const pixels = [0, 0, 0, 255, 255, 255, 255, 255];
      const painting = paint({ ...plain, textures: [{ width: 2, height: 1, pixels }] }, view, 8, 8);
      return [0, 1, 2, 3, 4, 5, 6, 7].map((x) => pixel(painting, x, 4)[0]);
    };
    expect(drawn()).toEqual([0, 0, 0, 0, 255, 255, 255, 255]);
    expect(drawn(true)).toEqual([0, 0, 32, 96, 159, 223, 255, 255]);
  });
});

describe('a shader', () => {
  it('gets the constants of the app after its first line', () => {
    expect(withConstants('#version 300 es\nvoid main() {}', { LAYERS: 256, FADED: '1u' })).toBe(
      '#version 300 es\n#define LAYERS 256\n#define FADED 1u\nvoid main() {}',
    );
  });
});
