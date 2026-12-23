import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { compareCatalogOrder } from '../src/lib/catalog/catalogOrder';
import {
  applyCatalogOrder,
  readCatalogOrder,
  catalogOrderAsset,
} from '../src/lib/catalog/catalogOrderIndex';
import { markSubtypes } from '../src/lib/catalog/itemSubtypes';
import { buildCatalogBrowseEntries } from '../src/lib/catalog/catalogVariants';
import { buildCatalogOrder } from '../tools/catalog-order';
import type { DecodedRepository } from '../tools/pack-builder/model';
import type { GeneratedPackManifest } from '../tools/pack-builder/manifest';
import type { DatasetManifest } from '../src/lib/dataset/datasetSchema';
import type { CatalogEntry } from '../src/lib/types';
import versions from '../public/versions-v7.json';

const fetchAsset = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/dataset/datasetAssets', async (original) => ({
  ...(await original<typeof import('../src/lib/dataset/datasetAssets')>()),
  fetchVerified: fetchAsset,
}));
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
      JSON.parse(buildCatalogOrder(source, manifest, ['fixture:stone', 'fixture:gone'])).subtypes,
    ).toEqual(['i:fixture:stone']);
    source.items[1]!.numericId = 2;
    expect(() => buildCatalogOrder(source, manifest)).toThrow('Conflicting registry ID');
  });
  it('takes the item types with variants from the export when it lists them', async () => {
    const manifest = JSON.parse(
      await readFile(`public/${versions.versions[0]!.packManifestUrl}`, 'utf8'),
    ) as DatasetManifest;
    fetchAsset.mockResolvedValue(
      gzipSync(
        JSON.stringify({
          schemaVersion: 1,
          datasetId: manifest.datasetId,
          sourceDataSha256: manifest.source?.dataSha256,
          registryIds: {},
          subtypes: ['i:fixture:snowball'],
        }),
      ),
    );
    // Neither is what the guess for older datasets would say.
    const items = [
      { ...entry('i:fixture:snowball:0', 1), internalName: 'snowball' },
      { ...entry('i:fixture:paper:5', 2, 5), internalName: 'paper' },
    ];
    applyCatalogOrder(
      items,
      (await readCatalogOrder(manifest, 'https://example.test/data/x/pack-manifest.json'))!,
    );
    markSubtypes(items);
    expect(items.map(({ hasSubtypes }) => hasSubtypes)).toEqual([true, false]);
  });
  it('binds the published companion to the export and puts Stone first without hardcoding an order', async () => {
    const active = versions.versions.find((version) => version.gtnhVersion === '2.9.0')!;
    const manifest = JSON.parse(
      await readFile(`public/${active.packManifestUrl}`, 'utf8'),
    ) as DatasetManifest;
    const url = 'https://example.test/browser/data/2.9.0/pack-manifest.json';
    const asset = catalogOrderAsset(manifest, url)!;
    const bytes = await readFile(`public/assets/sha256/${asset.sha256}`);
    expect(bytes.length).toBe(asset.bytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(asset.sha256);
    expect(JSON.parse(gunzipSync(bytes).toString()).sourceDataSha256).toBe(
      manifest.source?.dataSha256,
    );
    fetchAsset.mockResolvedValue(bytes);
    const items = [entry('i:minecraft:dirt:0', 999), entry('i:minecraft:stone:0', 999)];
    applyCatalogOrder(items, (await readCatalogOrder(manifest, url))!);
    expect(items.sort(compareCatalogOrder).map((item) => [item.id, item.numericId])).toEqual([
      ['i:minecraft:stone:0', 1],
      ['i:minecraft:dirt:0', 3],
    ]);
    expect(asset.url).toBe(`https://example.test/browser/assets/sha256/${asset.sha256}`);
    await expect(
      readCatalogOrder({ ...manifest, source: { dataSha256: 'wrong' } }, url),
    ).rejects.toThrow('does not match');
  });
});
