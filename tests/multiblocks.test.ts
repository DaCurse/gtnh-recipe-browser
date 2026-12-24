import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { OrbitCamera } from '../src/lib/multiblocks/camera';
import {
  decodeRuns,
  encodeRuns,
  SIDES,
  UNIT,
  VarintReader,
  VarintWriter,
  type MultiblockSprite,
} from '../src/lib/multiblocks/format';
import { FADED, Structure } from '../src/lib/multiblocks/structure';
import { packStructure } from '../tools/multiblocks/pack';
import type { RawMultiblock } from '../tools/multiblocks/raw';

const CASING = 0;
const GLASS = 1;
const TINTED = 2;
const HATCH = 3;
const CONTROLLER = 4;

type Cell = [x: number, y: number, z: number, block: number, element?: number];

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
  const cells = blocks.flatMap(([x, y, z, block, element = -1]) => {
    const drawn = SIDES.reduce((mask, [dx, dy, dz], side) => {
      const neighbor = at.get([x + dx, y + dy, z + dz].join());
      const hidden =
        neighbor !== undefined &&
        (![GLASS, TINTED].includes(neighbor) || (neighbor === block && block === GLASS));
      return hidden ? mask : mask | (1 << side);
    }, 0);
    return [x, y, z, block, block, drawn, element];
  });
  return { set, cells: deflateSync(Buffer.from(Int32Array.from(cells).buffer)).toString('base64') };
}

function raw(
  states: RawMultiblock['states'],
  controls = [{ key: 'tier', min: 1, max: 1, defined: false }],
): RawMultiblock {
  const names = ['Casing', 'Glass', 'Tinted Glass', 'Hatch', 'Controller'];
  return {
    name: 'Test',
    handler: 'test',
    class: 'Test',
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

const sprite = (number: number): MultiblockSprite => ({
  sheet: 0,
  cell: number,
  frames: 1,
  translucent: number === TINTED,
});
const pack = (input: RawMultiblock) => {
  const { data, report } = packStructure(input, sprite);
  return { structure: new Structure(data), report, data };
};

describe('multiblock numbers', () => {
  it('keeps numbers and runs', () => {
    const values = [0, 1, 127, 128, 300, 2 ** 31, 2 ** 40];
    const writer = new VarintWriter();
    for (const value of values) writer.write(value);
    const reader = new VarintReader(writer.finish());
    expect(values.map(() => reader.read())).toEqual(values);
    expect(reader.done).toBe(true);
    const cells = [0, 0, 0, 5, 5, 700, 0];
    expect([...decodeRuns(encodeRuns(cells), cells.length)]).toEqual(cells);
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
    expect(report.faceDifferences).toBe(0);
    const cells = structure.cells(structure.defaults());
    // Solid: 24 sides less 6 between them. Below glass the casing shows. Glass: 12 less 2 less 2.
    expect(structure.faces(cells).opaque.length / 2).toBe(18 + 8);
    // One level shows all its sides.
    expect(structure.faces(cells, 1).opaque.length / 2).toBe(12);
  });

  it('fades blocks and shows what is behind them', () => {
    const { structure } = pack(raw([state({ tier: 1 }, row)]));
    const cells = structure.cells(structure.defaults());
    const casing = cells[structure.at(2, 0, 0)]!;
    const { translucent } = structure.faces(cells, undefined, (entry) => entry === casing);
    expect(translucent.length / 2).toBe(12);
    expect(translucent[1]! & FADED).not.toBe(0);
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

  it('reports settings it gets wrong', () => {
    const { report } = pack(raw([...states, together[1]!], controls));
    expect(report.mismatches).toEqual([{ set: { tier: 2, glass: 2 }, blocks: 2 }]);
  });
});

describe('multiblock camera', () => {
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
