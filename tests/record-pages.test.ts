import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { encode, decode } from '@msgpack/msgpack';
import { afterEach, describe, expect, it } from 'vitest';
import { buildRecordPages, readLogicalAsset } from '../tools/pack-builder/recordPages';
import type { GeneratedPackManifest, ImmutableAsset } from '../tools/pack-builder/manifest';
import { assembleRecordPages } from '../tools/pack-builder/recordPageFormat';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});
async function directory() {
  const path = await mkdtemp(join(tmpdir(), 'record-pages-'));
  directories.push(path);
  return path;
}
async function asset(directory: string, records: unknown[]): Promise<ImmutableAsset> {
  const bytes = gzipSync(
    encode({ schemaVersion: 5, kind: 'recipeShard', logicalId: 'test', recipes: records }),
    { level: 9 },
  );
  const hash = createHash('sha256').update(bytes).digest('hex');
  await writeFile(join(directory, hash), bytes);
  return {
    id: 'test',
    sha256: hash,
    bytes: bytes.length,
    encoding: 'gzip',
    mediaType: 'application/msgpack',
    url: hash,
  };
}
describe('immutable record pages', () => {
  it('stores a record once per family and returns every shard as it was', async () => {
    const path = await directory();
    const records = Array.from({ length: 500 }, (_, id) => ({
      id: `recipe-${id}`,
      value: 'content'.repeat(100),
    }));
    const changed = [...records.slice(1).toReversed(), { id: 'inserted', value: 'new' }];
    const shards = [
      { ...(await asset(path, records)), family: 'recipes' as const },
      { ...(await asset(path, changed)), family: 'recipes' as const },
      { ...(await asset(path, records)), family: 'special' as const },
    ];
    const recordPages = await buildRecordPages(shards, path, '../..');
    expect(recordPages.map(({ family }) => family)).toEqual(['recipes', 'special']);
    const manifest = { recordPages } as GeneratedPackManifest;
    for (const [index, expected] of [records, changed, records].entries()) {
      const shard = await readLogicalAsset(shards[index]!, manifest, path);
      expect((decode(shard) as { recipes: unknown[] }).recipes).toEqual(expected);
    }
  });
  it('gives every shard of item details pages of its own', async () => {
    const path = await directory();
    const family = 'goods-details' as const;
    const shards = [
      { ...(await asset(path, [{ id: 'a' }])), id: 'left', family },
      { ...(await asset(path, [{ id: 'a' }, { id: 'b' }])), id: 'right', family },
    ];
    expect(await buildRecordPages(shards, path, '../..')).toHaveLength(2);
  });
  it('keeps an oversized singleton intact and rejects invalid selections and missing membership', async () => {
    const path = await directory();
    const logical = await asset(path, [{ id: 'large', text: 'x'.repeat(4_500_000) }]);
    const pages = await buildRecordPages([logical], path, '../..');
    expect(pages.some((page) => page.oversizedSingleton)).toBe(true);
    expect(
      (
        decode(
          await readLogicalAsset(logical, { recordPages: pages } as GeneratedPackManifest, path),
        ) as { recipes: unknown[] }
      ).recipes,
    ).toHaveLength(1);
    await expect(
      readLogicalAsset(logical, { recordPages: [] } as unknown as GeneratedPackManifest, path),
    ).rejects.toThrow('absent from manifest');
    expect(() => assembleRecordPages({ ...logical, segments: [[9, 0, 1]] }, new Map())).toThrow();
    expect(() =>
      assembleRecordPages(
        { ...logical, segments: [[0, -1, 1]] },
        new Map([[0, [new Uint8Array(1)]]]),
      ),
    ).toThrow();
  });
});
