import { describe, expect, it } from 'vitest';
import { compareCatalogOrder } from '../src/lib/catalog/catalogOrder';
import { applyCatalogOrder } from '../src/lib/catalog/catalogOrderIndex';
import { markSubtypes } from '../src/lib/catalog/itemSubtypes';
import { buildCatalogBrowseEntries } from '../src/lib/catalog/catalogVariants';
import { buildCatalogOrder } from '../tools/catalog-order';
import { openStore, storedVersions } from '../tools/shared-store/storeFiles';
import type { CatalogOrder } from '../src/lib/dataset/store/storeFormat';
import type { DecodedRepository } from '../tools/pack-builder/model';
import type { GeneratedPackManifest } from '../tools/pack-builder/manifest';
import type { CatalogEntry } from '../src/lib/types';

const entry = (id: string, numericId: number, damage = 0): CatalogEntry => ({
  id,
  numericId,
  damage,
  name: id,
  mod: 'fixture',
  kind: 'item',
  color: '#fff',
  glyph: 'x',
  tooltip: [],
});

describe('numeric catalogue order', () => {
  it('orders registry IDs and metadata numerically and keeps fluid IDs in a separate domain', () => {
    const entries = [
      entry('i:fixture:high:0', 10),
      entry('i:fixture:low:10', 2, 10),
      { ...entry('f:fixture:fluid', 0), kind: 'fluid' as const },
      entry('i:fixture:low:2', 2, 2),
    ];
    expect(buildCatalogBrowseEntries(entries).map((item) => item.id)).toEqual([
      'i:fixture:low:2',
      'i:fixture:low:10',
      'i:fixture:high:0',
      'f:fixture:fluid',
    ]);
    expect(
      compareCatalogOrder(entry('known', 1), { ...entry('unknown', 0), numericId: undefined }),
    ).toBeLessThan(0);
  });
  it('generates deterministic registry-level data and rejects contradictory variants', () => {
    const source = {
      items: [
        { id: 'i:fixture:stone:1', numericId: 1 },
        { id: 'i:fixture:stone:0:nbt', numericId: 1 },
      ],
      fluids: [],
    } as unknown as DecodedRepository;
    const manifest = {
      datasetId: 'fixture',
      source: { dataSha256: 'source' },
    } as GeneratedPackManifest;
    const result = buildCatalogOrder(source, manifest);
    expect(JSON.parse(result).registryIds).toEqual({ 'i:fixture:stone': 1 });
    expect(buildCatalogOrder({ ...source, items: [...source.items].reverse() }, manifest)).toBe(
      result,
    );
    expect(JSON.parse(result)).not.toHaveProperty('subtypes');
    expect(
      JSON.parse(
        buildCatalogOrder(source, manifest, { itemSubtypes: ['fixture:stone', 'fixture:gone'] }),
      ).subtypes,
    ).toEqual(['i:fixture:stone']);
    source.items[1]!.numericId = 2;
    expect(() => buildCatalogOrder(source, manifest)).toThrow('Conflicting registry ID');
  });
  it('lists the numbers of blocks as ranges that hold no other item type', () => {
    const numbers = { stone: 1, dirt: 3, sand: 9, ingot: 10, machine: 11147, wire: 11150 };
    const source = {
      items: Object.entries(numbers).map(([name, numericId]) => ({
        id: `i:fixture:${name}:0`,
        numericId,
      })),
      // Fluids have numbers of their own, so this one splits nothing.
      fluids: [{ id: 'f:fixture:water', numericId: 2 }],
    } as unknown as DecodedRepository;
    const manifest = { datasetId: 'fixture', source: {} } as GeneratedPackManifest;
    const blocks = (itemBlocks?: string[]) =>
      JSON.parse(buildCatalogOrder(source, manifest, { itemBlocks })).blocks as unknown;
    expect(
      blocks(['fixture:dirt', 'fixture:gone', 'fixture:machine', 'fixture:sand', 'fixture:stone']),
    ).toEqual([
      [1, 9],
      [11147, 11147],
    ]);
    expect(blocks()).toBeUndefined();
    expect(() => blocks(['fixture:gone'])).toThrow('names no block');
    // Two item types with one number cannot be told apart.
    source.items[0]!.numericId = 10;
    expect(() => blocks(['fixture:stone'])).toThrow('wrong about');
  });
  it('takes the item types with variants from the export when it lists them', () => {
    // Neither is what the guess for older datasets would say.
    const items = [
      { ...entry('i:fixture:snowball:0', 1), internalName: 'snowball' },
      { ...entry('i:fixture:paper:5', 2, 5), internalName: 'paper' },
    ];
    applyCatalogOrder(items, { registryIds: [], subtypes: ['i:fixture:snowball'] });
    markSubtypes(items);
    expect(items.map(({ hasSubtypes }) => hasSubtypes)).toEqual([true, false]);
  });
  it('puts Stone first in a published version without hardcoding an order', async () => {
    const { version } = (await storedVersions('public/store')).find(
      (entry) => entry.version.manifest.gtnhVersion === '2.9.0',
    )!;
    const { reader, close } = openStore('public/store', version);
    const items = [entry('i:minecraft:dirt:0', 999), entry('i:minecraft:stone:0', 999)];
    applyCatalogOrder(items, (await reader.part('order')) as CatalogOrder);
    await close();
    expect(items.sort(compareCatalogOrder).map((item) => [item.id, item.numericId])).toEqual([
      ['i:minecraft:stone:0', 1],
      ['i:minecraft:dirt:0', 3],
    ]);
  });
});
