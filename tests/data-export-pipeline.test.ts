import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assertMultiblockTabs,
  baseLayout,
  findRegressions,
  findSplitItems,
  retainedGoods,
  type ExportSummary,
} from '../tools/data-export/processing';
import { hasSharpPixels } from '../tools/data-export/icon-sharpness';
import { fingerprint, Stages } from '../tools/data-export/stages';
import { acquireLock } from '../tools/data-export/toolchain';
import type { GeneratedPackManifest } from '../tools/pack-builder/manifest';
import type { DecodedRepository } from '../tools/pack-builder/model';
import { DEFAULT_SHARED_LAYOUT_TARGETS } from '../tools/pack-builder/sharedLayout';
import { hideUnlistedGoods, type SpecialData } from '../tools/pack-builder/special';

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'export-pipeline-'));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

function manifest(
  gtnhVersion: string,
  goods: string[],
  recipeTypes: Record<string, string[]> = {},
): GeneratedPackManifest {
  return {
    formatVersion: 7,
    datasetId: `${gtnhVersion}-v7-r1`,
    gtnhVersion,
    sharedLayout: {
      schemaVersion: 1,
      targets: DEFAULT_SHARED_LAYOUT_TARGETS,
      prefixes: { recipeTypes, goods, oreDictionaries: [''], specialViews: {} },
    },
  } as unknown as GeneratedPackManifest;
}

describe('export steps', () => {
  const step = async (stages: Stages, key: string, content: string) =>
    stages.run('pack', key, ['out.txt'], async () => {
      await writeFile(join(directory, 'out.txt'), content);
      return content;
    });

  it('reuses a finished step only while its inputs and outputs are unchanged', async () => {
    const run = () => new Stages(directory, () => undefined);
    await expect(step(run(), 'a', 'first')).resolves.toBe('first');
    await expect(step(run(), 'a', 'second')).resolves.toBe('first');
    await expect(step(run(), 'b', 'third')).resolves.toBe('third');
    await writeFile(join(directory, 'out.txt'), 'edited by hand');
    await expect(step(run(), 'b', 'fourth')).resolves.toBe('fourth');
    await expect(
      step(new Stages(directory, () => undefined, new Set(['pack'])), 'b', 'fifth'),
    ).resolves.toBe('fifth');
  });

  it('can keep a finished step after its tools changed', async () => {
    const stages = new Stages(directory, () => undefined);
    await expect(stages.recordedKey('pack')).rejects.toThrow('no finished pack step');
    await expect(stages.recordedKey('pack', 'new')).resolves.toBe('new');
    await step(stages, 'old tools', 'first');
    await expect(step(stages, await stages.recordedKey('pack'), 'second')).resolves.toBe('first');
  });

  it('repeats a step that failed', async () => {
    const stages = new Stages(directory, () => undefined);
    await expect(
      stages.run('pack', 'a', ['out.txt'], () => Promise.reject(new Error('broken'))),
    ).rejects.toThrow('broken');
    expect(stages.current).toBe('pack');
    await expect(step(stages, 'a', 'repaired')).resolves.toBe('repaired');
  });

  it('includes imported helpers in the identity of a step', async () => {
    await writeFile(
      join(directory, 'main.ts'),
      "import { a } from './helper';\nexport default a;\n",
    );
    await writeFile(join(directory, 'helper.ts'), 'export const a = 1;\n');
    const key = (imports: boolean) =>
      fingerprint(directory, { files: ['main.ts'], imports, values: [] });
    const [alone, followed] = [await key(false), await key(true)];
    await writeFile(join(directory, 'helper.ts'), 'export const a = 2;\n');
    expect(await key(false)).toBe(alone);
    expect(await key(true)).not.toBe(followed);
  });

  it('refuses a second export while one is running and recovers after a crash', async () => {
    await mkdir(join(directory, 'cache'));
    const lock = join(directory, 'cache/export.lock');
    const release = await acquireLock(lock);
    await expect(acquireLock(lock)).rejects.toThrow();
    await release();
    // A process ID that cannot belong to a running process.
    await writeFile(lock, '4194304000');
    await (
      await acquireLock(lock)
    )();
    await expect(readFile(lock)).rejects.toThrow();
  });
});

describe('export checks', () => {
  const summary = (changes: Partial<ExportSummary> = {}): ExportSummary => ({
    items: 1000,
    fluids: 100,
    recipes: { macerator: 500, scanner: 2 },
    special: { crops: 150 },
    ...changes,
  });

  it('accepts growth and small differences', () => {
    expect(
      findRegressions(
        summary({ items: 995, recipes: { macerator: 600, scanner: 1, laser: 5 } }),
        summary(),
        0.01,
      ),
    ).toEqual([]);
  });

  it('names every kind of data that shrank or vanished', () => {
    expect(
      findRegressions(summary({ recipes: { scanner: 2 }, special: {} }), summary(), 0.25),
    ).toEqual(['recipes of macerator: 500 before, 0 now', 'NEI pages of crops: 150 before, 0 now']);
  });

  it('compares multiblocks with exports that have them', () => {
    const recorded = summary({ multiblocks: 348 });
    expect(findRegressions(recorded, summary(), 0.01)).toEqual([]);
    expect(findRegressions(summary({ multiblocks: 300 }), recorded, 0.01)).toEqual([
      'multiblocks: 348 before, 300 now',
    ]);
  });

  it('compares mobs with exports that have them', () => {
    const recorded = summary({ questMobs: 88 });
    expect(findRegressions(recorded, summary(), 0.01)).toEqual([]);
    expect(findRegressions(summary({ questMobs: 60 }), recorded, 0.01)).toEqual([
      'mobs of quests: 88 before, 60 now',
    ]);
    const shown = summary({ questMobs: 88, infoMobs: 402 });
    expect(findRegressions(shown, recorded, 0.01)).toEqual([]);
    expect(findRegressions(summary({ questMobs: 88, infoMobs: 300 }), shown, 0.01)).toEqual([
      'mobs of Mob Info: 402 before, 300 now',
    ]);
  });

  it('stops when a multiblock has no NEI tab', () => {
    const multiblocks = [{ handler: 'mod.First' }, { handler: 'mod.Second' }];
    const tabs = [{ specialViewTypeId: 'nei-mod.First' }, {}];
    expect(() => assertMultiblockTabs(multiblocks.slice(0, 1), tabs)).not.toThrow();
    expect(() => assertMultiblockTabs(multiblocks, tabs)).toThrow(/mod\.Second/);
  });

  it('finds an item exported twice because its NBT keys changed order', () => {
    const item = (id: string, nbt: string | null) => ({ id, name: 'Queen', nbt });
    expect(
      findSplitItems([
        item('i:mod:bee:0:aa', '{Mate:{a:1,b:[0:{x:1s,y:2s}]},Health:10}'),
        item('i:mod:bee:0:bb', '{Health:10,Mate:{b:[0:{y:2s,x:1s}],a:1}}'),
        item('i:mod:bee:1:cc', '{Health:10,Mate:{b:[0:{y:2s,x:1s}],a:1}}'),
        item('i:mod:bee:0:dd', '{Health:10s,Mate:{b:[0:{y:2s,x:1s}],a:1}}'),
        item('i:mod:bee:0', null),
      ]),
    ).toEqual(['Queen: i:mod:bee:0:aa and i:mod:bee:0:bb']);
  });

  it('collects the goods and ore names that special pages reference', () => {
    expect(
      retainedGoods([
        {
          neiHandlers: [{ iconGoodsId: 'i:b', catalystGoodsIds: ['i:a'] }],
          records: [{ slot: { goodsId: 'i:c' }, usageGoodsIds: ['i:ignored'], goodsIds: ['i:a'] }],
          oreDictionary: 'ingotIron',
          hostOreDictionaryId: 'oreIron',
        },
      ]),
    ).toEqual({
      goodsIds: ['i:a', 'i:b', 'i:c'],
      dictionaries: [{ oreDictionary: 'ingotIron' }, { oreDictionary: 'oreIron' }],
    });
  });
});

describe('dataset lineage', () => {
  it('extends the layout of every stored version', () => {
    const layout = baseLayout([
      manifest('2.9.1', ['', '0'], { macerator: [''] }),
      manifest('2.9.2', ['', '0', '0a'], { scanner: [''] }),
    ]);
    expect(layout.goods).toEqual(['', '0', '0a']);
    expect(Object.keys(layout.recipeTypes)).toEqual(['macerator', 'scanner']);
  });
});

describe('goods the NEI item panel does not list', () => {
  const item = (id: string, extra: object = {}) => ({
    id,
    searchable: true,
    productionRecipeIds: [],
    usageRecipeIds: [],
    container: null,
    ...extra,
  });

  it('hides them from search only when nothing but a NEI page shows them', () => {
    const repository = {
      items: [
        item('facade'),
        item('listed'),
        item('crafted', { productionRecipeIds: ['r:1'] }),
        item('used', { usageRecipeIds: ['r:1'] }),
        item('aspects only', { usageRecipeIds: ['r:asp'] }),
        item('bucket', { container: {} }),
        item('ingot'),
      ],
      oreDictionaries: [{ itemIds: ['ingot'] }],
      recipeTypes: [
        { id: 'craft', name: 'Shaped Crafting' },
        { id: 'asp', name: 'Item aspects' },
      ],
      recipes: [
        { id: 'r:1', recipeTypeId: 'craft' },
        { id: 'r:asp', recipeTypeId: 'asp' },
      ],
    } as unknown as DecodedRepository;
    const special = {
      unlistedGoods: ['facade', 'crafted', 'used', 'aspects only', 'bucket', 'ingot'],
    } as unknown as SpecialData;
    expect(hideUnlistedGoods(special, repository)).toBe(2);
    expect(repository.items.filter((entry) => !entry.searchable).map((entry) => entry.id)).toEqual([
      'facade',
      'aspects only',
    ]);
  });

  it('changes nothing for exports without the list', () => {
    const repository = { items: [item('facade')], oreDictionaries: [] } as unknown;
    expect(hideUnlistedGoods({} as SpecialData, repository as DecodedRepository)).toBe(0);
  });
});

describe('icon sharpness', () => {
  const icon = (color: (x: number, y: number) => number) =>
    new Uint8Array(
      Uint32Array.from({ length: 64 * 64 }, (_, index) => color(index % 64, index >> 6)).buffer,
    );

  it('accepts whole texture pixels and rejects smoothed ones', () => {
    expect(
      hasSharpPixels(
        icon((x, y) => (x >> 2) + (y >> 2) * 16),
        64,
      ),
    ).toBe(true);
    expect(
      hasSharpPixels(
        icon((x) => x),
        64,
      ),
    ).toBe(false);
  });
});
