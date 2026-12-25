import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreDataset } from '../src/lib/dataset/store/storeSource';
import { exportProblem, movedVersions } from '../tools/data-export/rebuild-store';
import { addVersion } from '../tools/shared-store/addVersion';
import { buildStore } from '../tools/shared-store/buildStore';
import type { PackDataset } from '../tools/shared-store/packDataset';
import type { IconPixels } from '../tools/shared-store/sheets';
import { removeVersions, sha256, storedVersions } from '../tools/shared-store/storeFiles';
import { stagedVersions, withActivated } from '../tools/shared-store/versionsIndex';

// libvips otherwise keeps sheets open across cleanup on Windows.
sharp.cache(false);

const SIZE = 64;
const icon = (color: number): IconPixels => new Uint32Array(SIZE * SIZE).fill(0xff000000 | color);
const io = (goodsId: string, slot: number) => ({
  kind: 'item',
  goodsId,
  slot,
  amount: 1,
  probability: 1,
});

/**
 * A dataset with items named by `names`. Each turns the previous one into itself.
 * `shade` changes every icon by that much.
 */
function dataset(gtnhVersion: string, revision: string, names: string[], shade = 0): PackDataset {
  const id = (name: string) => `i:test:${name}:0`;
  const sheet = sha256(new TextEncoder().encode(`${names.join()}${shade}`));
  const shards: Record<string, Record<string, unknown>> = {
    goods: {
      goods: names.map((name, index) => ({
        id: id(name),
        name,
        kind: 'item',
        mod: 'test',
        internalName: name,
        damage: 0,
        searchMask: [0, 0, 0, 0],
        tooltipId: null,
        icon: { sheetId: 'sheet', index },
      })),
    },
    core: { kind: 'core', oreDictionaries: [] },
    'recipe-types': { kind: 'recipeTypes', recipeTypes: [] },
    special: { kind: 'specialMetadata', specialViewTypes: [], specialServiceIcons: [] },
    remaps: { kind: 'recipeRemaps', obsoleteRecipeRemaps: {} },
    details: {
      goods: names.map((name) => ({ id: id(name), nbt: `{of:"${name}"}` })),
      lists: [],
      goodsTooltips: [],
    },
    recipes: {
      logicalId: 'recipes',
      recipes: names.slice(1).map((name, index) => ({
        id: `recipe-${name}`,
        recipeTypeId: 'type',
        searchMask: [0, 0, 0, 0],
        inputs: [io(id(names[index]!), 0)],
        outputs: [io(id(name), 1)],
        gt: { voltageTier: index % 2 },
        note: `A long note that every version has in common, about ${name}. `.repeat(20),
      })),
    },
  };
  const asset = (logicalId: string, extra = {}) => ({ id: logicalId, logicalId, ...extra });
  const manifest = {
    formatVersion: 7,
    datasetId: `${gtnhVersion}-v7-r${revision}`,
    gtnhVersion,
    revision,
    catalogAssets: [
      asset('goods', { role: 'goods' }),
      asset('core', { role: 'core' }),
      asset('recipe-types', { role: 'recipeTypes' }),
      asset('special', { role: 'specialMetadata' }),
      asset('remaps', { role: 'recipeRemaps' }),
    ],
    goodsDetailShards: [asset('details', { prefix: '' })],
    ingredientGroupShards: [],
    recipeShards: [asset('recipes', { recipeTypeId: 'type', recipeCount: names.length - 1 })],
    specialDataShards: [],
    totals: { recipes: names.length - 1 },
    iconSheets: [{ id: 'sheet', sha256: sheet, columns: 1024 / SIZE }],
  };
  const read = async ({ logicalId }: { logicalId: string }) => structuredClone(shards[logicalId]);
  // The pictures of a sheet share their memory.
  const pixels = new Uint32Array(256 * SIZE * SIZE);
  const pictures = Array.from({ length: 256 }, (_, index) => {
    const picture = pixels.subarray(index * SIZE * SIZE, (index + 1) * SIZE * SIZE);
    const color = names[index] && parseInt(sha256(Buffer.from(names[index])).slice(0, 6), 16);
    picture.set(icon(color ? color + shade : 0));
    return picture;
  });
  return {
    manifest,
    iconSize: SIZE,
    workFolder,
    order: async () => ({ registryIds: [] }),
    goods: async () => structuredClone(shards.goods!.goods),
    shard: read,
    shards: (assets: Array<{ logicalId: string }>) => Promise.all(assets.map(read)),
    readyParts: async () => [],
    pictureHashes: async () =>
      new Map([[sheet, pictures.map((p) => createHash('sha256').update(p).digest('base64'))]]),
    pictures: async function* (cells: Iterable<string>) {
      for (const cell of cells) yield [cell, pictures[Number(cell.slice(65))]];
    },
  } as unknown as PackDataset;
}

const workFolder = join(tmpdir(), `gtnh-store-work-${process.pid}`);

describe('adding versions to a store', () => {
  let store: string;
  let ranges = true;
  beforeEach(async () => {
    store = await mkdtemp(join(tmpdir(), 'gtnh-store-test-'));
    const network = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: URL | string, init?: RequestInit) => {
      const url = String(input);
      // The decompressor loads itself from a data URL.
      if (!url.startsWith('file:')) return network(input, init);
      const [, first, last] = /bytes=(\d+)-(\d+)/.exec(new Headers(init?.headers).get('range')!)!;
      const bytes = await readFile(fileURLToPath(url));
      if (!ranges) return new Response(bytes);
      return new Response(bytes.subarray(Number(first), Number(last) + 1), { status: 206 });
    });
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    ranges = true;
    await rm(store, { recursive: true, force: true });
  });

  /** What the app reads: items with their details and icon colors, and recipes. */
  async function read(gtnhVersion: string) {
    const { name, version } = (await storedVersions(store)).find(
      (entry) => entry.version.manifest.gtnhVersion === gtnhVersion,
    )!;
    const source = new StoreDataset(
      version,
      pathToFileURL(join(store, name)).href,
      version.manifest.datasetId,
    );
    const { resolved } = await source.buildCatalog(() => {});
    const items: Record<string, unknown> = {};
    for (const entry of resolved.entries) {
      const { data, info } = await sharp(fileURLToPath(entry.icon!.url))
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const { index, columns } = entry.icon!;
      const start = Math.floor(index / columns) * SIZE * info.width + (index % columns) * SIZE;
      const color = [...data.subarray(start * 4, start * 4 + 3)].reverse();
      items[entry.name] = [
        Buffer.from(color).toString('hex'),
        (await source.details(entry.id)).get(entry.id)!.nbt,
      ];
    }
    const recipes = await source.recipes(version.manifest.recipeShards[0]!);
    return { items, recipes: recipes.map(({ id }) => id), graph: await source.chainGraph() };
  }
  const expected = (names: string[]) =>
    Object.fromEntries(
      names.map((name) => [name, [sha256(Buffer.from(name)).slice(0, 6), `{of:"${name}"}`]]),
    );

  it('keeps older files as they are and returns every version', async () => {
    await addVersion(dataset('1.0', 'a', ['iron', 'gold', 'tin']), store);
    const files = async () =>
      Object.fromEntries(
        await Promise.all(
          (await readdir(store, { recursive: true, withFileTypes: true }))
            .filter((entry) => entry.isFile())
            .map(async ({ parentPath, name }) => {
              return [name, sha256(await readFile(join(parentPath, name)))] as const;
            }),
        ),
      );
    const before = await files();
    const added = await addVersion(dataset('1.1', 'b', ['iron', 'zinc', 'tin']), store);
    expect(await files()).toMatchObject(before);
    // The old sheet is used again, and one more has the new picture.
    expect(added.version.sheets.map(({ first, count }) => [first, count])).toEqual([
      [0, 3],
      [3, 1],
    ]);
    expect(added.version.parts.find(({ key }) => key === 'recipes')!.prefix).toBeDefined();

    const old = await read('1.0');
    expect(old.items).toEqual(expected(['iron', 'gold', 'tin']));
    expect(old.recipes).toEqual(['recipe-gold', 'recipe-tin']);
    const next = await read('1.1');
    expect(next.items).toEqual(expected(['iron', 'zinc', 'tin']));
    expect(next.recipes).toEqual(['recipe-tin', 'recipe-zinc']);
    expect(next.graph.recipes).toHaveLength(2);
  });

  it('has parts that older versions lack', async () => {
    const names = ['iron', 'gold', 'tin'];
    const multiblocks = {
      multiblocks: names.map((name) => ({ name, controller: `i:test:${name}:0` })),
    };
    const source = ({ name, version }: Awaited<ReturnType<typeof addVersion>>) =>
      new StoreDataset(version, pathToFileURL(join(store, name)).href, version.manifest.datasetId);
    const without = await addVersion(dataset('1.0', 'a', names), store);
    const withThem = await addVersion(
      Object.assign(dataset('1.1', 'b', names), {
        readyParts: async () => [['multiblocks', multiblocks]],
      }),
      store,
    );
    expect(await source(without).optionalPart('multiblocks')).toBeUndefined();
    expect(await source(withThem).optionalPart('multiblocks')).toEqual(multiblocks);
    expect(without.version.manifest.totals.multiblocks).toBeUndefined();
    expect(withThem.version.manifest.totals).toMatchObject({ recipes: 2, multiblocks: 3 });
    // The normal download has them.
    const { parts } = withThem.version;
    const { sha256: hash } = parts.find(({ key }) => key === 'multiblocks')!;
    expect(source(withThem).assets.some((asset) => asset.sha256 === hash)).toBe(true);
  });

  it('replaces a version that others build on', async () => {
    await addVersion(dataset('1.0', 'a', ['iron', 'gold', 'tin']), store);
    await addVersion(dataset('1.1', 'b', ['iron', 'zinc', 'tin']), store);
    await addVersion(dataset('1.0', 'c', ['iron', 'lead', 'tin']), store);
    const removed = await removeVersions(
      store,
      ({ manifest }) => manifest.datasetId === '1.0-v7-ra',
    );
    expect(removed).toEqual(['1.0-v7-ra']);
    expect((await read('1.0')).items).toEqual(expected(['iron', 'lead', 'tin']));
    expect((await read('1.1')).items).toEqual(expected(['iron', 'zinc', 'tin']));

    // Without its last version, the store has nothing of it left.
    await removeVersions(store, () => true);
    expect((await readdir(store, { recursive: true })).sort()).toEqual(['icons']);
  });

  it('builds a new store without what older data left', async () => {
    const newest = dataset('1.1', 'c', ['iron', 'zinc', 'tin']);
    await addVersion(dataset('1.0', 'a', ['iron', 'gold', 'tin']), store);
    await addVersion(dataset('1.1', 'b', ['iron', 'lead', 'tin']), store);
    const versions = await storedVersions(store);
    const index = versions.reduce((list, version) => withActivated(list, version), {
      schemaVersion: 1 as const,
      generatedAt: '',
      versions: [],
    } as Parameters<typeof withActivated>[0]);
    const old = store;
    store = join(old, 'rebuilt');
    try {
      const add = (directory: string, pack: PackDataset) => addVersion(pack, directory);
      const copied = { from: old, versions: versions.slice(0, 1) };
      const rebuilt = await buildStore(store, copied, [newest], add);
      expect((await read('1.0')).items).toEqual(expected(['iron', 'gold', 'tin']));
      expect((await read('1.1')).items).toEqual(expected(['iron', 'zinc', 'tin']));
      // A copied version keeps its files, and new data has a new ID.
      expect(rebuilt[0]!.name).toBe(versions[0]!.name);
      expect(movedVersions(index, rebuilt)).toEqual([]);

      const alone = dataset('1.1', 'b', ['iron', 'lead', 'tin']);
      const compacted = await buildStore(store, { from: old, versions: [] }, [alone], add);
      expect(compacted).toHaveLength(1);
      expect(compacted[0]!.version.parts.every(({ prefix }) => prefix === undefined)).toBe(true);
      // The same data in other files would cost visitors their downloads.
      expect(movedVersions(index, compacted)).toEqual(['1.1']);
    } finally {
      store = old;
    }
  });

  it('rebuilds only from exports that may become public', () => {
    const report = { status: 'complete' as const, datasetId: 'new', tabsToReview: [] };
    expect(exportProblem('new', 'old', { ...report, compared: true })).toBeUndefined();
    expect(exportProblem('old', 'old', undefined)).toBeUndefined();
    expect(exportProblem('new', 'old', undefined)).toMatch('not finished');
    expect(exportProblem('newer', 'old', { ...report, compared: true })).toMatch('not finished');
    expect(exportProblem('new', 'old', report)).toMatch('not compared');
    expect(
      exportProblem('new', 'old', { ...report, compared: true, tabsToReview: ['Fuel'] }),
    ).toMatch('Fuel');
  });

  it('counts recipes by machine tier', async () => {
    const { version } = await addVersion(
      dataset('1.0', 'a', ['iron', 'gold', 'tin', 'lead']),
      store,
    );
    expect(version.manifest.recipeCounts).toEqual({
      type: [
        [2, null, 0],
        [1, null, 1],
      ],
    });
  });

  it('stores no picture again that only the renderer changed', async () => {
    const names = ['iron', 'gold', 'tin'];
    const first = await addVersion(dataset('1.0', 'a', names), store);
    const same = await addVersion(dataset('1.1', 'b', names, 0x010101), store);
    expect(same.version.sheets).toEqual(first.version.sheets);
    const redrawn = await addVersion(dataset('1.2', 'c', names, 0x101010), store);
    expect(redrawn.version.sheets.at(-1)).toMatchObject({ first: 3, count: 3 });
  });

  it('prefers pictures on the sheet that a version needs most', async () => {
    const names = ['iron', 'gold', 'tin'];
    const first = await addVersion(dataset('1.0', 'a', names), store);
    const second = await addVersion(dataset('1.1', 'b', ['iron'], 0x030303), store);
    expect(second.version.sheets).not.toEqual(first.version.sheets);
    // Iron looks like both earlier pictures, gold and tin only like the first.
    const third = await addVersion(dataset('1.2', 'c', names, 0x010101), store);
    expect(third.version.sheets).toEqual(first.version.sheets);
  });

  it('makes its files elsewhere and moves them in when they are complete', async () => {
    const pack = dataset('1.0', 'a', ['iron', 'gold', 'tin']);
    pack.pictures = () => {
      throw new Error('stopped');
    };
    await expect(addVersion(pack, store)).rejects.toThrow('stopped');
    expect(await readdir(store)).toEqual(['icons']);
    expect(existsSync(workFolder)).toBe(false);

    // Earlier exporters left these.
    await writeFile(join(store, '1.0-v7-ra.pixels'), 'pictures');
    await addVersion(dataset('1.0', 'a', ['iron', 'gold', 'tin']), store);
    expect((await readdir(store)).map((name) => name.split('.').at(-1)).sort()).toEqual([
      'data',
      'icons',
      'json',
    ]);
  });

  it('names a damaged version', async () => {
    const { name } = await addVersion(dataset('1.0', 'a', ['iron', 'gold', 'tin']), store);
    const half = (await readFile(join(store, name))).subarray(0, 1000);
    await writeFile(join(store, name), half);
    await expect(storedVersions(store)).rejects.toThrow(name);
  });

  it('takes back a dataset that was removed', async () => {
    await addVersion(dataset('1.0', 'a', ['iron', 'gold', 'tin']), store);
    await addVersion(dataset('1.1', 'b', ['iron', 'zinc', 'tin']), store);
    await removeVersions(store, ({ manifest }) => manifest.gtnhVersion === '1.0');
    await addVersion(dataset('1.0', 'a', ['iron', 'gold', 'tin']), store);
    await addVersion(dataset('1.2', 'd', ['lead', 'gold']), store);
    expect((await read('1.0')).items).toEqual(expected(['iron', 'gold', 'tin']));
    expect((await read('1.1')).items).toEqual(expected(['iron', 'zinc', 'tin']));
    expect((await read('1.2')).items).toEqual(expected(['lead', 'gold']));
  });

  it('reads from a server that always sends whole files', async () => {
    ranges = false;
    await addVersion(dataset('2.0', 'a', ['copper', 'silver']), store);
    expect((await read('2.0')).items).toEqual(expected(['copper', 'silver']));
  });

  it('lists each version with its download sizes', async () => {
    await addVersion(dataset('1.0', 'a', ['iron', 'gold']), store);
    const [stored] = await storedVersions(store);
    const empty = { schemaVersion: 1 as const, generatedAt: '', versions: [] };
    expect(stagedVersions(empty, [stored!])).toEqual([stored]);
    const index = withActivated(empty, stored!, 3);
    expect(stagedVersions(index, [stored!])).toEqual([]);
    expect(index.rollout).toEqual({ epoch: 3, targetDatasetId: '1.0-v7-ra' });
    const [version] = index.versions;
    expect(version!.packManifestUrl).toBe(`./store/${stored!.name}`);
    const source = new StoreDataset(stored!.version, 'https://test/store/x.json', '1.0-v7-ra');
    expect(version!.offlineBytes).toBe(
      source.assets.reduce((total, { bytes }) => total + bytes, 0),
    );
    expect(version!.catalogBytes).toBeGreaterThan(0);
  });
});
