import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { OrbitCamera } from '../src/lib/multiblocks/camera';
import {
  decodeRuns,
  encodeRuns,
  SIDES,
  UNIT,
  type MultiblockIndex,
  type MultiblockLibrary,
  type MultiblockStructures,
} from '../src/lib/multiblocks/format';
import { loadMultiblocks } from '../src/lib/multiblocks/repository';
import { FADED, farthestFirst, Structure } from '../src/lib/multiblocks/structure';
import { decodeColumns, encodeColumns } from '../src/lib/dataset/store/columns';
import { MultiblockPacker } from '../tools/multiblocks/pack';
import { CELL_VALUES, stateCells, type RawMultiblock } from '../tools/multiblocks/raw';

describe('order of see-through faces', () => {
  const at = (x: number, y: number, z: number) => (x | (y << 10) | (z << 20)) >>> 0;

  it('draws whatever a block covers before it, from inside and outside', () => {
    const blocks: number[][] = [];
    for (let x = 0; x < 5; x++)
      for (let y = 0; y < 4; y++) for (let z = 0; z < 6; z++) blocks.push([x, y, z]);
    const faces = Uint32Array.from(blocks.flatMap(([x, y, z], face) => [at(x!, y!, z!), face]));
    for (const eye of [
      [2.5, 1.5, 3.5],
      [-40.2, 90.7, 12.1],
      [2.1, 3000, -7],
    ]) {
      const sorted = farthestFirst(faces, eye);
      const turn = new Map(blocks.map((_, index) => [sorted[index * 2 + 1]!, index]));
      expect(turn.size).toBe(blocks.length);
      const cell = eye.map(Math.floor);
      // The nearer block is between the eye and the farther one on every axis.
      const between = (near: number[], far: number[]) =>
        near.every((value, axis) => {
          const [from, to] = [cell[axis]!, far[axis]!].sort((left, right) => left - right);
          return value >= from! && value <= to!;
        });
      for (const [far, block] of blocks.entries())
        for (const [near, other] of blocks.entries())
          if (near !== far && between(other, block))
            expect(turn.get(far)!).toBeLessThan(turn.get(near)!);
    }
  });

  it('keeps the order of the faces of a block', () => {
    const faces = Uint32Array.from([at(0, 0, 0), 1, at(3, 0, 0), 2, at(0, 0, 0), 3]);
    expect([...farthestFirst(faces, [0.5, 0.5, 0.5])]).toEqual([
      at(3, 0, 0),
      2,
      at(0, 0, 0),
      1,
      at(0, 0, 0),
      3,
    ]);
    expect(farthestFirst(new Uint32Array(), [0, 0, 0])).toHaveLength(0);
  });
});

const NO_GOODS = { ids: [], numbers: new Map<string, number>() };
const CASING = 0;
const GLASS = 1;
const TINTED = 2;
const HATCH = 3;
const CONTROLLER = 4;

type Cell = [x: number, y: number, z: number, block: number, element?: number, model?: number];

function cube(sprite: number): number[][] {
  return SIDES.map((normal) => {
    const axis = normal.findIndex((value) => value !== 0);
    const [a, b] = [0, 1, 2].filter((other) => other !== axis);
    const corners = [
      [0, 0],
      [0, UNIT],
      [UNIT, UNIT],
      [UNIT, 0],
    ].flatMap(([first, second]) => {
      const corner = [0, 0, 0];
      corner[axis] = normal[axis]! > 0 ? UNIT : 0;
      corner[a!] = first!;
      corner[b!] = second!;
      return [...corner, first!, second!, 0xffffffff];
    });
    return [sprite, 0, ...corners];
  });
}

function state(set: Record<string, number>, blocks: Cell[]): RawMultiblock['states'][number] {
  const at = new Map(blocks.map((cell) => [cell.slice(0, 3).join(), cell[3]]));
  const cells = blocks.flatMap(([x, y, z, block, element = -1, model = block]) => {
    const drawn = SIDES.reduce((mask, [dx, dy, dz], side) => {
      const neighbor = at.get([x + dx, y + dy, z + dz].join());
      const hidden =
        neighbor !== undefined &&
        (![GLASS, TINTED].includes(neighbor) || (neighbor === block && block === GLASS));
      return hidden ? mask : mask | (1 << side);
    }, 0);
    return [x, y, z, block, model, drawn, element];
  });
  return { set, cells: deflateSync(Buffer.from(Int32Array.from(cells).buffer)).toString('base64') };
}

/** The same, as recorded for a setting that brings no new see-through block. */
function withoutFaces({ set, cells }: RawMultiblock['states'][number]) {
  const numbers = stateCells(cells);
  for (let at = 5; at < numbers.length; at += CELL_VALUES) numbers[at] = -1;
  return { set, cells: deflateSync(Buffer.from(numbers.buffer)).toString('base64') };
}

function raw(
  states: RawMultiblock['states'],
  controls = [{ key: 'tier', min: 1, max: 1, defined: false }],
): RawMultiblock {
  const names = ['Casing', 'Glass', 'Tinted Glass', 'Hatch', 'Controller'];
  return {
    name: 'Test',
    handler: 'test',
    controller: 'i:test:4',
    controls,
    hints: { 1: 'Any Hatch' },
    components: [],
    blocks: names.map((name, index) => ({
      item: `i:test:${index}`,
      name,
      group: index === HATCH ? 'hatch' : index === CONTROLLER ? 'controller' : 'block',
      opaque: index !== GLASS && index !== TINTED,
      block: 'test',
      meta: index,
    })),
    models: names.map((_, index) => cube(index)),
    elements: [{ dot: 1, candidates: [['i:test:3'], ['i:test:0']] }],
    states,
  };
}

function packAll(...inputs: RawMultiblock[]) {
  const packer = new MultiblockPacker((texture) => texture);
  for (const input of inputs) packer.add(input);
  return packer.finish({
    sprites: [CASING, GLASS, TINTED, HATCH, CONTROLLER].map((number) => ({
      size: 16,
      translucent: number === TINTED,
      ...(number === HATCH ? { animation: [[0, 1]] as Array<[number, number]> } : {}),
    })),
    marks: { hovered: CASING, selected: CASING, both: CASING },
  });
}

const pack = (input: RawMultiblock) => {
  const { parts, reports } = packAll(input);
  const { multiblocks } = parts.get('multiblocks') as MultiblockIndex;
  const { structures } = parts.get(
    `multiblock-structures-${multiblocks[0]!.group}`,
  ) as MultiblockStructures;
  return {
    structure: new Structure(structures[0]!, parts.get('multiblock-library') as MultiblockLibrary),
    report: reports[0]!,
  };
};

describe('multiblock parts', () => {
  const one = [state({ tier: 1 }, [[0, 0, 0, CONTROLLER]])];

  it('keeps runs', () => {
    const cells = [0, 0, 0, 5, 5, 700, 0];
    expect([...decodeRuns(encodeRuns(cells))]).toEqual(cells);
  });

  it('come out of the store as they went in', () => {
    const { parts } = packAll(raw(one), { ...raw(one), controller: 'i:test:9' });
    for (const value of parts.values())
      expect(decodeColumns(encodeColumns([value], NO_GOODS), NO_GOODS)).toEqual([value]);
  });

  it('leaves out multiblocks without blocks and refuses a second one of a controller', () => {
    const packer = new MultiblockPacker((texture) => texture);
    expect(packer.add({ ...raw(one), blocks: [] })).toBe(false);
    expect(packer.add(raw(one))).toBe(true);
    expect(() => packer.add(raw(one))).toThrow('the controller of another');
  });

  it('opens by item, and loads the rest of a multiblock once', async () => {
    const { parts } = packAll({
      ...raw(one),
      components: [['i:test:0', 2, 'glass'], ['i:test:4']],
    });
    const read: string[] = [];
    const multiblocks = await loadMultiblocks(
      async <T>(key: string) => (read.push(key), parts.get(key) as T),
      () => undefined,
    );
    const records = await multiblocks!.specialFor('i:test:0', 'recipes', 'nei-test');
    expect(records.map(({ payload }) => payload)).toEqual([
      { multiblock: 0, tier: 2, channels: ['glass'] },
    ]);
    expect(read).toEqual(['multiblocks']);
    await multiblocks!.structure(0);
    await multiblocks!.structure(0);
    expect(read).toHaveLength(3);
  });

  it('has none in versions without them', async () => {
    expect(
      await loadMultiblocks(
        async () => undefined,
        () => undefined,
      ),
    ).toBeUndefined();
  });
});

describe('multiblock structure', () => {
  const row: Cell[] = [
    [0, 0, 0, CONTROLLER],
    [1, 0, 0, HATCH, 0],
    [2, 0, 0, CASING],
    [3, 0, 0, CASING],
    [2, 1, 0, GLASS],
    [3, 1, 0, GLASS],
  ];

  it('lists components as the game does', () => {
    const { structure } = pack(raw([state({ tier: 1 }, row)]));
    const cells = structure.cells(structure.defaults());
    expect(structure.components(cells).map(({ goods, amount }) => [goods, amount])).toEqual([
      ['i:test:4', 1],
      ['i:test:1', 2],
      ['i:test:0', 2],
      ['i:test:3', 1],
    ]);
    expect(structure.components(cells, 1).map(({ goods }) => goods)).toEqual(['i:test:1']);
  });

  it('leaves out the faces the game leaves out', () => {
    const { structure, report } = pack(raw([state({ tier: 1 }, row)]));
    expect(report.unmeasured).toEqual([]);
    const cells = structure.cells(structure.defaults());
    // Solid: 24 sides less 6 between them. Below glass the casing shows. Glass: 12 less 2 less 2.
    expect(structure.faces(cells).opaque.length / 2).toBe(18 + 8);
    // One level shows all its sides.
    expect(structure.faces(cells, 1).opaque.length / 2).toBe(12);
  });

  it('shows every side of a model from a special renderer', () => {
    const input = raw([state({ tier: 1 }, row)]);
    const drawn = (color: number) =>
      cube(GLASS).map(([texture, , ...corners]) => [
        texture!,
        1,
        ...corners.map((value, at) => (at % 6 === 5 ? color : value)),
      ]);
    const faces = (color: number) => {
      const models = input.models.with(GLASS, drawn(color));
      const { structure, report } = pack({ ...input, models });
      expect(report.unmeasured).toEqual([]);
      const { opaque, translucent } = structure.faces(structure.cells([1]));
      return [opaque.length / 2, translucent.length / 2];
    };
    expect(faces(0xffffffff)).toEqual([18 + 12, 0]);
    // A color can be see-through where the texture is not.
    expect(faces(0x80ffffff)).toEqual([18, 12]);
  });

  it('fades blocks and shows what is behind them', () => {
    const { structure } = pack(raw([state({ tier: 1 }, row)]));
    const cells = structure.cells(structure.defaults());
    const casing = cells[structure.at(2, 0, 0)]!;
    const { translucent } = structure.faces(
      cells,
      undefined,
      (kind) => kind === structure.kind(casing),
    );
    expect(translucent.length / 2).toBe(12);
    expect(translucent[1]! & FADED).not.toBe(0);
  });

  it('knows which moving textures are visible', () => {
    const { structure } = pack(raw([state({ tier: 1 }, row)]));
    const cells = structure.cells(structure.defaults());
    const hatch = structure.sprites.indexOf(HATCH);
    expect([...structure.faces(cells).moving]).toEqual([hatch]);
    expect([...structure.faces(cells, 1).moving]).toEqual([]);
  });

  it('colors the outside of hatch positions only', () => {
    const cells: Cell[] = [
      [0, 0, 0, HATCH, 0],
      [1, 0, 0, CASING, 0],
      [2, 0, 0, CASING],
    ];
    const { structure } = pack(raw([state({ tier: 1 }, cells)]));
    expect(structure.hatchFaces(structure.accepts([1])).length / 2).toBe(10);
  });

  it('finds the block under the pointer', () => {
    const { structure } = pack(raw([state({ tier: 1 }, row)]));
    const cells = structure.cells([1]);
    expect(structure.pick(cells, [2.5, 9, 0.5], [0, -1, 0])).toBe(structure.at(2, 1, 0));
    expect(structure.pick(cells, [2.5, 9, 0.5], [0, -1, 0], 0)).toBe(structure.at(2, 0, 0));
    expect(structure.pick(cells, [-5, 0.5, 0.5], [1, 0, 0])).toBe(structure.at(0, 0, 0));
    expect(structure.pick(cells, [-5, 5, 0.5], [1, 0, 0])).toBeUndefined();
    expect(structure.pick(cells, [2.5, 9, 0.5], [0, 1, 0])).toBeUndefined();
  });
});

describe('multiblock sliders', () => {
  const controls = [
    { key: 'tier', min: 1, max: 2, defined: false },
    { key: 'glass', min: 1, max: 2, defined: true },
  ];
  /** Tier 2 adds a level, and so moves the glass up. */
  const tower = (tier: number, glass: number): Cell[] => [
    [0, 0, 0, CONTROLLER],
    ...Array.from({ length: tier }, (_, y): Cell => [0, y + 1, 0, CASING]),
    [0, tier + 1, 0, glass],
  ];
  const states = [
    state({ tier: 1 }, tower(1, GLASS)),
    state({ tier: 2 }, tower(2, GLASS)),
    state({ tier: 1, glass: 1 }, tower(1, GLASS)),
    state({ tier: 1, glass: 2 }, tower(1, TINTED)),
  ];
  const together = [
    state({ tier: 2, glass: 1 }, tower(2, GLASS)),
    state({ tier: 2, glass: 2 }, tower(2, TINTED)),
  ];

  it('follows a slider that moves the blocks of another', () => {
    const { structure, report } = pack(raw([...states, ...together], controls));
    expect(report.mismatches).toEqual([]);
    const cells = structure.cells([2, 2]);
    expect(structure.components(cells).map(({ goods }) => goods)).toEqual([
      'i:test:4',
      'i:test:0',
      'i:test:2',
    ]);
    expect(structure.bounds(structure.cells([1, 0]))?.max).toEqual([0, 2, 0]);
    expect(structure.bounds(structure.cells([2, 0]))?.max).toEqual([0, 3, 0]);
  });

  it('finds which of two sliders decides about a third', () => {
    // The crown is on top of whatever the tier and the frame make of the tower.
    const crowned = (tier: number, frame: number, crown: number): Cell[] => {
      const height = frame ? 2 + frame : tier;
      return [
        ...tower(height, GLASS).slice(0, -1),
        [0, height + 1, 0, crown === 2 ? TINTED : crown === 1 ? HATCH : GLASS],
      ];
    };
    const values = [0, 1, 2];
    const all = [1, 2].flatMap((tier) =>
      values.flatMap((frame) =>
        values.map((crown) =>
          state(
            { tier, ...(frame ? { frame } : {}), ...(crown ? { crown } : {}) },
            crowned(tier, frame, crown),
          ),
        ),
      ),
    );
    const { report } = pack(
      raw(all, [
        controls[0]!,
        { key: 'frame', min: 1, max: 2, defined: true },
        { key: 'crown', min: 1, max: 2, defined: true },
      ]),
    );
    expect(report.mismatches).toEqual([]);
  });

  it('knows the faces between blocks that only a later setting has', () => {
    const wall = (tier: number, block: number): Cell[] => [
      [0, 0, 0, CONTROLLER],
      [0, 1, 0, block],
      [1, 1, 0, block],
      ...(tier === 2 ? ([[0, 2, 0, block]] as Cell[]) : []),
    ];
    const settings = [
      state({ tier: 1 }, wall(1, TINTED)),
      state({ tier: 1, glass: 1 }, wall(1, TINTED)),
      state({ tier: 1, glass: 2 }, wall(1, GLASS)),
      state({ tier: 2 }, wall(2, TINTED)),
    ];
    const { structure, report } = pack(raw(settings, controls));
    expect(report.unmeasured).toEqual([]);
    const faces = (glass: number) => {
      const { opaque, translucent } = structure.faces(structure.cells([1, glass]));
      return (opaque.length + translucent.length) / 2;
    };
    // 18 less the one on the controller. Only plain glass leaves out the two in between.
    expect([faces(0), faces(2)]).toEqual([17, 15]);

    // Without the faces of the second glass it would look like it has them all.
    settings[2] = withoutFaces(settings[2]!);
    expect(pack(raw(settings, controls)).report.unmeasured).toEqual(['Glass']);
  });

  it('gives a glass the connections that only another glass was recorded with', () => {
    const controls = [
      { key: 'tier', min: 1, max: 2, defined: false },
      { key: 'glass', min: 0, max: 1, defined: false },
    ];
    // A connected glass has another picture on the sides with a neighbor.
    const connected = (alone: number, joined: number, side: number) =>
      cube(alone).map((face, at) => (at === side ? [joined, ...face.slice(1)] : face));
    const setting = (set: Record<string, number>, block: number, model: number) =>
      state(set, [
        [0, 0, 0, CONTROLLER],
        [2, 0, 0, block, -1, model],
      ]);
    const input = raw(
      [
        setting({ tier: 1 }, GLASS, 5),
        setting({ tier: 2 }, GLASS, 6),
        setting({ tier: 1, glass: 1 }, TINTED, 7),
      ],
      controls,
    );
    const { structure } = pack({
      ...input,
      models: [
        ...input.models,
        connected(GLASS, HATCH, 0),
        connected(GLASS, HATCH, 1),
        connected(TINTED, CONTROLLER, 0),
      ],
    });
    const entry = structure.cells([2, 1])[structure.at(2, 0, 0)]!;
    const { name, sprites } = structure.kind(entry);
    expect(name).toBe('Tinted Glass');
    expect(structure.model(entry).textures.map((texture) => sprites[texture])).toEqual([
      TINTED,
      CONTROLLER,
      TINTED,
      TINTED,
      TINTED,
      TINTED,
    ]);
  });

  it('knows what two sliders do together at every value of a third', () => {
    // A capacitor two tiers above its glass is left out with all that comes after it.
    const bank = (tier: number, glass: number, capacitor: number): Cell[] => {
      const levels = Array.from({ length: tier }, (_, index) => index + 1);
      const wall = levels.map((y): Cell => [0, y, 0, [HATCH, GLASS, TINTED, CASING][glass]!]);
      if (glass && capacitor > glass + 1) return [[0, 0, 0, CONTROLLER], ...wall];
      const block = [CASING, CASING, HATCH, TINTED, GLASS][capacitor]!;
      return [
        [0, 0, 0, CONTROLLER],
        ...wall,
        ...levels.map((y): Cell => [1, y, 0, block]),
        [0, tier + 1, 0, CASING],
      ];
    };
    const setting = (tier: number, glass: number, capacitor: number) =>
      state(
        { tier, ...(glass ? { glass } : {}), ...(capacitor ? { capacitor } : {}) },
        bank(tier, glass, capacitor),
      );
    const tiers = [1, 2, 3, 4, 5, 6];
    const glasses = [0, 1, 2, 3];
    const capacitors = [0, 1, 2, 3, 4];
    const recorded = [
      ...tiers.flatMap((tier) => glasses.map((glass) => setting(tier, glass, 0))),
      ...tiers.flatMap((tier) =>
        capacitors.slice(1).map((capacitor) => setting(tier, 0, capacitor)),
      ),
      ...glasses
        .slice(1)
        .flatMap((glass) => capacitors.slice(1).map((capacitor) => setting(1, glass, capacitor))),
    ];
    const rows = tiers.slice(1).flatMap((tier) => [setting(tier, 1, 3), setting(tier, 2, 4)]);
    const checks = [setting(5, 1, 4), setting(3, 2, 3), setting(6, 3, 4)];
    const sliders = [
      { key: 'tier', min: 1, max: 6, defined: false },
      { key: 'glass', min: 0, max: 3, defined: false },
      { key: 'capacitor', min: 0, max: 4, defined: false },
    ];
    expect(pack(raw([...recorded, ...checks], sliders)).report.mismatches).not.toEqual([]);
    const { structure, report } = pack(raw([...recorded, ...rows, ...checks], sliders));
    expect(report.mismatches).toEqual([]);
    for (const tier of tiers)
      for (const glass of glasses)
        for (const capacitor of capacitors) {
          const cells = structure.cells([tier, glass, capacitor]);
          const blocks = [...cells.entries()].flatMap(([position, entry]) =>
            entry ? [[...structure.position(position), structure.kind(entry).item].join()] : [],
          );
          const expected = bank(tier, glass, capacitor).map(([x, y, z, block]) =>
            [x, y, z, `i:test:${block}`].join(),
          );
          expect(blocks.sort()).toEqual(expected.sort());
        }
  });

  it('builds the levels that a long slider repeats', () => {
    const sliders = [controls[0]!, { key: 'height', min: 0, max: 8, defined: false, cut: 300 }];
    /** Glass between a controller below and a hatch on top. Tier 2 has a casing next to them. */
    const pillar = (tier: number, height: number, top = HATCH): Cell[] => [
      [0, 0, 0, CONTROLLER],
      ...Array.from({ length: height || 1 }, (_, y): Cell => [0, y + 1, 0, GLASS]),
      [0, (height || 1) + 1, 0, top, 0],
      ...(tier === 2 ? ([[1, 0, 0, CASING]] as Cell[]) : []),
    ];
    const heights = [1, 2, 3, 4, 5, 6, 7, 8];
    const recorded = [
      state({ tier: 1 }, pillar(1, 0)),
      state({ tier: 2 }, pillar(2, 0)),
      ...heights.map((height) => state({ tier: 1, height }, pillar(1, height))),
    ];
    const samples = [
      withoutFaces(state({ tier: 1, height: 150 }, pillar(1, 150))),
      withoutFaces(state({ tier: 2, height: 300 }, pillar(2, 300))),
    ];
    const { structure, report } = pack(raw([...recorded, ...samples], sliders));
    expect(report).toMatchObject({ mismatches: [], candidateDifferences: 0, cut: [] });
    expect(structure.data.controls[1]!.max).toBe(300);
    expect(structure.data.size[1]).toBe(10);
    const cells = structure.cells([2, 211]);
    expect(structure.bounds(cells)?.max).toEqual([1, 212, 0]);
    expect(structure.components(cells).map(({ goods, amount }) => [goods, amount])).toEqual([
      ['i:test:4', 1],
      ['i:test:1', 211],
      ['i:test:0', 1],
      ['i:test:3', 1],
    ]);
    expect(structure.accepts([2, 211])[structure.at(0, 212, 0)]).toBe(1);
    expect(structure.pick(cells, [0.5, 400, 0.5], [0, -1, 0])).toBe(structure.at(0, 212, 0));

    // The game leaves out what is above the top of its world.
    const low = withoutFaces(state({ tier: 1, height: 300 }, pillar(1, 300).slice(0, 201)));
    const limited = pack(raw([...recorded, samples[0]!, low], sliders));
    expect(limited.report).toMatchObject({ mismatches: [], candidateDifferences: 0 });
    const highest = (height: number) =>
      limited.structure.bounds(limited.structure.cells([1, height]))?.max[1];
    expect([198, 199, 200, 201, 300].map(highest)).toEqual([199, 200, 200, 200, 200]);
    // The last glass is another one than those below it, wherever it ends up.
    const edged = (height: number, room = Infinity) => {
      const cells = pillar(1, height).filter(([, y]) => y <= room);
      const last = Math.min(height || 1, room);
      return state(
        { tier: 1, ...(height ? { height } : {}) },
        cells.map(([x, y, z, block, accepted]) =>
          y === last ? [x, y, z, block, 0] : [x, y, z, block, accepted],
        ),
      );
    };
    const edges = [0, ...heights].map((height) => edged(height));
    const far = [150, 300].map((height) => withoutFaces(edged(height, 200)));
    const { report: closed } = pack(raw([...edges, ...far], sliders));
    expect(closed).toMatchObject({ mismatches: [], candidateDifferences: 0 });

    // Another top at the end shows that not only a level was added.
    const topped = (top: number) =>
      pack(
        raw(
          [...recorded, withoutFaces(state({ tier: 1, height: 300 }, pillar(1, 300, top)))],
          sliders,
        ),
      ).report;
    expect(topped(CONTROLLER)).toMatchObject({ mismatches: [{ blocks: 1 }], otherHatches: [] });
    // One that also fits there is only another choice of the game.
    expect(topped(CASING)).toMatchObject({ mismatches: [], otherHatches: [{ blocks: 1 }] });
    expect(() => pack(raw(recorded, sliders))).toThrow('nothing to check its levels with');
    // Nothing repeats, so the slider ends where the recording does.
    const flat = heights.map((height) => state({ tier: 1, height }, pillar(1, 1)));
    const cut = pack(raw([recorded[0]!, ...flat], sliders));
    expect(cut.report.cut).toEqual([{ key: 'height', max: 8, game: 300 }]);
    expect(cut.structure.data.controls[1]!.max).toBe(8);
  });

  it('reports settings it gets wrong', () => {
    const { report } = pack(raw([...states, together[1]!], controls));
    expect(report.mismatches).toEqual([{ set: { tier: 2, glass: 2 }, blocks: 2 }]);
  });
});

describe('multiblock camera', () => {
  it('keeps the blocks in the picture however the view was moved', () => {
    const camera = new OrbitCamera();
    camera.reset({ min: [0, 0, 0], max: [2, 3, 2] });
    camera.zoom(5);
    camera.pan(400, 0, 500);
    for (let turn = 0; turn < 360; turn += 15) {
      camera.turn = turn;
      const matrix = camera.matrix(1, [1.5, 2, 1.5], 4);
      const clip = (row: number) =>
        matrix[row]! * 1.5 + matrix[4 + row]! * 2 + matrix[8 + row]! * 1.5 + matrix[12 + row]!;
      // Blocks behind the eye have no depth.
      if (clip(3) > 4) expect(Math.abs(clip(2) / clip(3))).toBeLessThan(1);
    }
  });
  const bounds = { min: [0, 0, 0], max: [2, 3, 2] } as const;

  it('opens where the game does', () => {
    const camera = new OrbitCamera();
    camera.reset({ min: [...bounds.min], max: [...bounds.max] });
    expect(camera.target).toEqual([1.5, 2, 1.5]);
    expect(camera.distance).toBeCloseTo((7 * (1 + Math.log10(4))) / 1.5);
    const near = camera.distance;
    camera.reset({ min: [...bounds.min], max: [...bounds.max] }, 0.5);
    expect(camera.distance).toBeGreaterThan(near * 2);
  });

  it('looks at its target through the middle of the picture', () => {
    const camera = new OrbitCamera();
    camera.reset({ min: [...bounds.min], max: [...bounds.max] });
    const ray = camera.ray(200, 100, 400, 200);
    const reached = camera.eye.map((value, axis) => value + ray[axis]! * camera.distance);
    for (const axis of [0, 1, 2]) expect(reached[axis]).toBeCloseTo(camera.target[axis]!);
  });

  it('moves with the pointer and stays the right way up', () => {
    const camera = new OrbitCamera();
    camera.rotate(0, 500);
    expect(camera.tilt).toBeLessThan(90);
    camera.rotate(-400, 0);
    expect(camera.turn).toBeGreaterThanOrEqual(0);
    camera.zoom(1e9);
    expect(camera.distance).toBe(999);
  });
});
