import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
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
  it('reuses frozen records after insertions, deletion, modification and reordering without a base manifest', async () => {
    const first = await directory();
    const records = Array.from({ length: 500 }, (_, id) => ({
      id: `recipe-${id}`,
      value: 'content'.repeat(100),
    }));
    const original = await asset(first, records);
    const pages = await buildRecordPages([original], first, '../..', []);
    const prior = { recordPages: pages } as GeneratedPackManifest;
    for (const changed of [
      [...records, { id: 'inserted', value: 'new' }],
      records.slice(1),
      records.map((record, i) => (i === 20 ? { ...record, value: 'modified' } : record)),
      records.toReversed(),
    ]) {
      const next = await directory();
      const logical = await asset(next, changed);
      const nextPages = await buildRecordPages([logical], next, '../..', [
        { manifest: prior, assetsDirectory: first },
      ]);
      expect(
        pages.every((page) => nextPages.some((nextPage) => nextPage.sha256 === page.sha256)),
      ).toBe(true);
      expect(
        nextPages.filter((page) => !pages.some((previous) => previous.sha256 === page.sha256))
          .length,
      ).toBeLessThanOrEqual(1);
      const result = await readLogicalAsset(
        logical,
        { recordPages: nextPages } as GeneratedPackManifest,
        next,
      );
      expect((decode(result) as { recipes: unknown[] }).recipes).toEqual(changed);
      for (const page of pages)
        expect(await readFile(join(next, page.sha256))).toEqual(
          await readFile(join(first, page.sha256)),
        );
    }
  });
  it('leaves behind a lazy page that only shares a header or a few records', async () => {
    const first = await directory();
    const records = Array.from({ length: 100 }, (_, id) => ({
      id: `recipe-${id}`,
      value: createHash('sha512').update(String(id)).digest('hex'),
    }));
    const original = { ...(await asset(first, records)), family: 'recipes' as const };
    const pages = await buildRecordPages([original], first, '../..', []);
    const prior = {
      manifest: {
        recordPages: pages,
        recipeShards: [original],
      } as unknown as GeneratedPackManifest,
      assetsDirectory: first,
    };
    for (const [kept, reused] of [
      [10, false],
      [90, true],
    ] as const) {
      const next = await directory();
      const changed = records.map((record, index) =>
        index < kept ? record : { ...record, id: `changed-${index}` },
      );
      const logical = { ...(await asset(next, changed)), family: 'recipes' as const };
      const nextPages = await buildRecordPages([logical], next, '../..', [prior]);
      expect(nextPages.some((page) => page.sha256 === pages[0]!.sha256)).toBe(reused);
      const result = await readLogicalAsset(
        logical,
        { recordPages: nextPages } as GeneratedPackManifest,
        next,
      );
      expect((decode(result) as { recipes: unknown[] }).recipes).toEqual(changed);
    }
  });
  it('consolidates fragmented bootstrap reuse without rewriting predecessor or lazy pages', async () => {
    const first = await directory();
    const records = Array.from({ length: 17 }, (_, id) => ({ id: `item-${id}` }));
    const pages: ImmutableAsset[] = [];
    for (const record of records) {
      const bytes = gzipSync(encode([encode(record)]), { level: 9 });
      const hash = createHash('sha256').update(bytes).digest('hex');
      await writeFile(join(first, hash), bytes);
      pages.push({
        id: hash,
        sha256: hash,
        bytes: bytes.length,
        family: 'bootstrap',
        encoding: 'gzip',
        mediaType: 'application/msgpack',
        url: hash,
      });
    }
    const previousLazy = {
      ...(await asset(first, [{ id: 'lazy-recipe' }])),
      family: 'recipes' as const,
    };
    const lazyPages = await buildRecordPages([previousLazy], first, '../..', []);
    const prior = { recordPages: [...pages, ...lazyPages] } as GeneratedPackManifest;
    const next = await directory();
    const logical = await asset(next, records);
    const lazy = { ...(await asset(next, [{ id: 'lazy-recipe' }])), family: 'recipes' as const };
    const nextPages = await buildRecordPages([logical, lazy], next, '../..', [
      { manifest: prior, assetsDirectory: first },
    ]);
    expect(nextPages.filter((page) => page.family === 'bootstrap')).toHaveLength(1);
    expect(
      nextPages.filter((page) => page.family === 'recipes').map((page) => page.sha256),
    ).toEqual(lazyPages.map((page) => page.sha256));
    const manifest = { recordPages: nextPages } as GeneratedPackManifest;
    expect(
      (decode(await readLogicalAsset(logical, manifest, next)) as { recipes: unknown[] }).recipes,
    ).toEqual(records);
    expect(
      (decode(await readLogicalAsset(lazy, manifest, next)) as { recipes: unknown[] }).recipes,
    ).toEqual([{ id: 'lazy-recipe' }]);
    for (const page of [...pages, ...lazyPages]) {
      const bytes = await readFile(join(first, page.sha256));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(page.sha256);
    }
  });
  it('compacts costly isolated deltas while keeping cheap changes on shared pages', async () => {
    const fixture = (label: string) =>
      Array.from({ length: 100 }, (_, index) => ({
        id: index,
        text: createHash('sha256').update(`${label}:${index}`).digest('hex'),
      }));
    const original = fixture('original');
    const first = await directory();
    const detail = { ...(await asset(first, original)), family: 'goods-details' as const };
    const originalPages = await buildRecordPages([detail], first, '../..', []);
    const prior = {
      recordPages: originalPages,
      goodsDetailShards: [detail],
    } as GeneratedPackManifest;
    for (const [changed, expectedPages] of [
      [original, 1],
      [[...original, ...fixture('delta').slice(0, 1)], 2],
      [fixture('replacement'), 1],
    ] as const) {
      const next = await directory();
      const logical = { ...(await asset(next, changed.slice())), family: 'goods-details' as const };
      const pages = await buildRecordPages([logical], next, '../..', [
        { manifest: prior, assetsDirectory: first },
      ]);
      expect(pages).toHaveLength(expectedPages);
      const decoded = await readLogicalAsset(
        logical,
        { recordPages: pages } as GeneratedPackManifest,
        next,
      );
      expect((decode(decoded) as { recipes: unknown[] }).recipes).toEqual(changed);
      expect(pages.some(({ sha256 }) => sha256 === originalPages[0]?.sha256)).toBe(
        changed === original || expectedPages === 2,
      );
    }
  });
  it('keeps an oversized singleton intact and rejects invalid selections and missing membership', async () => {
    const path = await directory();
    const logical = await asset(path, [{ id: 'large', text: 'x'.repeat(4_500_000) }]);
    const pages = await buildRecordPages([logical], path, '../..', []);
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
