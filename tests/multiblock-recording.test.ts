import { decode } from '@msgpack/msgpack';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FRAMES_PART,
  LIBRARY_PART,
  TEXTURES_PART,
  type MultiblockFrames,
  type MultiblockLibrary,
  type MultiblockTextures,
} from '../src/lib/multiblocks/format';
import {
  describeDifference,
  newDifferences,
  type Difference,
} from '../tools/multiblocks/differences';
import { RECORDING_FORMAT, type RawMultiblock, type RawSprite } from '../tools/multiblocks/raw';
import { packRecording } from '../tools/multiblocks/recording';
import { joinTextures, readTexture } from '../tools/multiblocks/textures';

const RED = 0xff0000ff;
const GREEN = 0xff00ff00;
const BLUE = 0xffff0000;
const TINT = 0x80ffffff;
/** Another color that can't be seen. */
const CLEAR = 0x00123456;

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'multiblock-recording-'));
  await mkdir(join(folder, 'sprites'));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

/** Saves a texture of 2 by 2 pixels, or of as many frames of them. */
async function texture(name: string, ...frames: number[][]): Promise<RawSprite> {
  const file = `${name.replace(/\W/g, '-')}.png`;
  await sharp(new Uint8Array(Uint32Array.from(frames.flat()).buffer), {
    raw: { width: 2, height: 2 * frames.length, channels: 4 },
  })
    .png()
    .toFile(join(folder, 'sprites', file));
  return {
    name,
    file,
    width: 2,
    height: 2,
    ...(frames.length > 1
      ? { frames: frames.length, animation: frames.map((_, frame) => [frame, 3]) }
      : {}),
  };
}

const plain = (color: number) => [color, color, color, color];

describe('block textures', () => {
  const read = (sprite: RawSprite) => readTexture(join(folder, 'sprites', sprite.file), sprite);

  it('keeps equal ones once, sorted by name whatever the order of the recording', async () => {
    const sprites = [
      await texture('test:c', plain(RED)),
      await texture('test:b', plain(GREEN)),
      // Looks like the first one, because its color can't be seen.
      await texture('test:d', [CLEAR, GREEN, GREEN, GREEN]),
      await texture('test:e', [0, GREEN, GREEN, GREEN]),
      await texture('test:a', plain(TINT)),
    ];
    const joined = joinTextures(await Promise.all(sprites.map(read)));
    expect(joined.stills.pictures).toEqual([
      plain(TINT),
      plain(GREEN),
      plain(RED),
      [0, GREEN, GREEN, GREEN],
    ]);
    expect(joined.numbers).toEqual([2, 1, 3, 3, 0]);
    expect(joined.sprites.map(({ translucent }) => translucent)).toEqual([
      true,
      false,
      false,
      false,
    ]);

    const turned = joinTextures(await Promise.all([...sprites].reverse().map(read)));
    expect(turned.stills).toEqual(joined.stills);
    expect(turned.numbers).toEqual([...joined.numbers].reverse());
  });

  it('keeps every frame of a moving one', async () => {
    const joined = joinTextures([await read(await texture('test:a', plain(RED), plain(BLUE)))]);
    expect(joined.sprites).toEqual([
      {
        size: 2,
        translucent: false,
        animation: [
          [0, 3],
          [1, 3],
        ],
      },
    ]);
    expect(joined.frames).toEqual({ sprites: [{ sprite: 0, frames: [plain(RED), plain(BLUE)] }] });
  });

  it('keeps showing a frame when the next one does not exist, as the game does', async () => {
    const sprite = await texture('test:a', plain(RED), plain(BLUE));
    const animation = [
      [2, 1],
      [1, 3],
      [2, 4],
      [0, 5],
    ] as RawSprite['animation'];
    expect((await read({ ...sprite, animation })).sprite.animation).toEqual([
      [0, 1],
      [1, 3],
      [1, 4],
      [0, 5],
    ]);
  });

  it('rejects one that is not square', async () => {
    const sprite = await texture('test:a', plain(RED), plain(BLUE));
    await expect(read({ ...sprite, frames: 1 })).rejects.toThrow('test:a is 2×4, not square');
  });
});

describe('a recording', () => {
  /** One face of a block on the ground. */
  const quad = (number: number) => [
    number,
    0,
    ...[0, 1, 2, 3].flatMap((corner) => [corner, 0, 0, 0, 0, 0xffffffff]),
  ];
  const cells = (block: number, element = -1) => ({
    cells: deflateSync(
      Buffer.from(
        Int32Array.from([0, 0, 0, 0, 0, 1, -1, 1, 0, 0, block, block, 1, element]).buffer,
      ),
    ).toString('base64'),
  });

  async function record(
    sprites: RawSprite[],
    numbers: number[],
    format = RECORDING_FORMAT,
    changes: Partial<RawMultiblock> = {},
  ) {
    const block = (item: string, group: 'block' | 'controller') => ({
      item,
      name: item,
      group,
      opaque: true,
      block: item,
      meta: 0,
    });
    const multiblock: RawMultiblock = {
      name: 'Furnace',
      handler: 'test',
      controller: 'i:test:0',
      controls: [{ key: 'tier', min: 1, max: 2, defined: false, cut: 9 }],
      hints: {},
      components: [['i:test:0']],
      blocks: [
        block('i:test:0', 'controller'),
        block('i:test:1', 'block'),
        block('i:test:2', 'block'),
      ],
      models: numbers.map((number) => [quad(number)]),
      elements: [{ candidates: [['i:test:3']] }],
      states: [
        { set: { tier: 1 }, ...cells(1) },
        { set: { tier: 2 }, ...cells(2) },
      ],
      ...changes,
    };
    const files = {
      'index.json': {
        format,
        multiblocks: [
          { name: 'Furnace', controller: 'i:test:0', file: 'furnace.json' },
          { name: 'Crusher', controller: 'i:test:9', file: 'crusher.json' },
        ],
      },
      'furnace.json': multiblock,
      'crusher.json': { ...multiblock, name: 'Crusher', controller: 'i:test:9', blocks: [] },
      'sprites.json': sprites,
      'marks.json': { hovered: numbers[0], selected: numbers[1], both: numbers[2] },
    };
    for (const [name, value] of Object.entries(files))
      await writeFile(join(folder, name), JSON.stringify(value));
  }

  it('gives blocks their textures under new numbers', async () => {
    // The game numbered them c, a, b; the controller has b, the others c and a.
    const sprites = [
      await texture('test:c', plain(BLUE)),
      await texture('test:a', plain(RED)),
      await texture('test:b', plain(GREEN), plain(RED)),
    ];
    await record(sprites, [2, 0, 1]);
    const { packed, report } = await packRecording(folder);
    const parts = new Map(decode(packed) as Array<[string, unknown]>);
    const { pictures } = parts.get(TEXTURES_PART) as MultiblockTextures;
    const { kinds, marks } = parts.get(LIBRARY_PART) as MultiblockLibrary;
    const color = (sprite: number) => pictures[sprite]![0];
    expect(pictures).toEqual([plain(RED), plain(GREEN), plain(BLUE)]);
    expect(kinds.map(({ item, sprites }) => [item, sprites.map(color)])).toEqual([
      ['i:test:0', [GREEN]],
      ['i:test:1', [BLUE]],
      ['i:test:2', [RED]],
    ]);
    expect([marks.hovered, marks.selected, marks.both].map(color)).toEqual([GREEN, BLUE, RED]);
    expect((parts.get(FRAMES_PART) as MultiblockFrames).sprites).toEqual([
      { sprite: 1, frames: [plain(GREEN), plain(RED)] },
    ]);
    expect(report.multiblocks).toEqual([
      { name: 'Furnace', handler: 'test', controller: 'i:test:0', invisible: [] },
    ]);
    expect(report.goodsIds).toEqual(['i:test:0', 'i:test:1', 'i:test:2', 'i:test:3']);
    expect(report.states).toBe(2);
    expect(report.differences).toEqual([
      { name: 'Crusher', controller: 'i:test:9', kind: 'empty', amounts: {} },
      { name: 'Furnace', controller: 'i:test:0', kind: 'cut', amounts: { tier: 9 } },
    ]);
  });

  it('shows the crafted anvil for a damage that no anvil item has', async () => {
    const block = (item: string) => ({
      item,
      picked: item,
      group: 'block' as const,
      opaque: false,
      block: item,
      meta: 15,
    });
    await record([await texture('test:a', plain(RED))], [0, 0, 0], RECORDING_FORMAT, {
      blocks: ['i:test:steelAnvil:3', 'i:test:anvil:2', 'i:test:casing:3'].map(block),
    });
    const { report } = await packRecording(folder);
    expect(report.goodsIds).toEqual([
      'i:test:3',
      'i:test:anvil:2',
      'i:test:casing:3',
      'i:test:steelAnvil:0',
    ]);
  });

  it('may show another hatch that fits in the same place', async () => {
    const differences = async (candidates: string[][]) => {
      await record([await texture('test:a', plain(RED))], [0, 0, 0], RECORDING_FORMAT, {
        controls: [{ key: 'tier', min: 1, max: 2, defined: false }],
        elements: [{ candidates }],
        // The game shows another block the next time.
        states: [
          { set: { tier: 1 }, ...cells(1, 0) },
          { set: { tier: 2 }, ...cells(1, 0) },
          { set: { tier: 2 }, ...cells(2, 0) },
        ],
      });
      const { report } = await packRecording(folder);
      return report.differences.filter(({ name }) => name === 'Furnace');
    };
    const furnace = { name: 'Furnace', controller: 'i:test:0' };
    const amounts = { blocks: 1, settings: 1 };
    expect(await differences([['i:test:1'], ['i:test:2']])).toEqual([
      { ...furnace, kind: 'hatches', amounts },
    ]);
    expect(await differences([['i:test:1']])).toEqual([{ ...furnace, kind: 'blocks', amounts }]);
  });

  it('is refused if an earlier exporter made it', async () => {
    await record([await texture('test:a', plain(RED))], [0, 0, 0], 1);
    await expect(packRecording(folder)).rejects.toThrow('format 1 instead of 3');
    await writeFile(join(folder, 'index.json'), '[]');
    await expect(packRecording(folder)).rejects.toThrow('--fresh multiblocks');
  });
});

describe('differences from the game', () => {
  const wrong = (blocks: number, controller = 'i:test:0'): Difference => ({
    name: 'Furnace',
    controller,
    kind: 'blocks',
    amounts: { blocks, settings: 1 },
  });
  const known = [{ ...wrong(4), reason: 'It is known' }];

  it('are new when nobody knows them or they grew', () => {
    expect(newDifferences([wrong(4), wrong(3)], known, '2.9.0')).toEqual([]);
    const others = [wrong(5), wrong(4, 'i:test:1'), { ...wrong(4), kind: 'cut' as const }];
    expect(newDifferences(others, known, '2.9.0')).toEqual(others);
  });

  it('are known in one line of versions only', () => {
    const known = [{ ...wrong(4), versions: '2.8.', reason: 'Looked at' }];
    expect(newDifferences([wrong(4)], known, '2.8.0')).toEqual([]);
    expect(newDifferences([wrong(4)], known, '2.9.0')).toEqual([wrong(4)]);
  });

  it('may show any hatch that fits', () => {
    expect(newDifferences([{ ...wrong(4), kind: 'hatches' as const }], [], '2.8.0')).toEqual([]);
  });

  it('say which multiblock and how much', () => {
    expect(describeDifference(wrong(4))).toEqual({
      subject: 'Furnace (i:test:0)',
      error: 'blocks are wrong for some settings: blocks 4, settings 1',
    });
  });
});
