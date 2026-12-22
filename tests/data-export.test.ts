import { contentRevision } from '../tools/pack-builder/manifest';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  argumentsMap,
  assertImmutableManifestBytes,
  auditRenderedItemPaths,
  referencedSharedObjectHashes,
  unreferencedSharedObjectNames,
  validateCombinedTooltipSchema,
  nextRolloutEpoch,
  withPublishedVersion,
  type VersionsIndex,
} from '../tools/data-export/lib';

describe('data export tooling', () => {
  it('retains only physical objects owned by supported published manifests', () => {
    const first = 'a'.repeat(64);
    const second = 'b'.repeat(64);
    const orphan = 'c'.repeat(64);
    const manifests = [
      {
        formatVersion: 7,
        recordPages: [{ sha256: first }],
        iconSheets: [{ sha256: second }],
      },
      {
        formatVersion: 4,
        recordPages: [{ sha256: orphan }],
        iconSheets: [],
      },
    ];

    expect(referencedSharedObjectHashes(manifests)).toEqual(new Set([first, second]));
    expect(unreferencedSharedObjectNames([orphan, second, first], manifests)).toEqual([orphan]);
    expect(() => unreferencedSharedObjectNames(['not-a-hash'], manifests)).toThrow(/filename/);
  });

  it('parses paired CLI arguments and rejects incomplete input', () => {
    expect(argumentsMap(['--version', '2.9.0-beta-2']).get('version')).toBe('2.9.0-beta-2');
    expect(() => argumentsMap(['--version'])).toThrow(/Invalid argument/);
  });
  it('retains registered companion objects only while their owning dataset is published', () => {
    const asset = 'd'.repeat(64),
      orphan = 'e'.repeat(64);
    const manifests = [{ formatVersion: 7, datasetId: 'current', recordPages: [], iconSheets: [] }];
    const companions = [{ datasetId: 'current', assets: [{ sha256: asset }] }];
    expect(unreferencedSharedObjectNames([asset, orphan], manifests, companions)).toEqual([orphan]);
    expect(
      unreferencedSharedObjectNames([asset, orphan], manifests, [
        { ...companions[0]!, datasetId: 'retired' },
      ]),
    ).toEqual([asset, orphan]);
    expect(() =>
      referencedSharedObjectHashes(manifests, [
        { datasetId: 'current', assets: [{ sha256: 'invalid' }] },
      ]),
    ).toThrow(/companion SHA/);
  });

  it('rejects changing bytes behind an immutable dataset URL', () => {
    const original = new TextEncoder().encode('{"formatVersion":4}');
    const identical = new TextEncoder().encode('{"formatVersion":4}');
    const changed = new TextEncoder().encode('{"formatVersion":6}');

    expect(() => assertImmutableManifestBytes(original, identical, 'dataset')).not.toThrow();
    expect(() => assertImmutableManifestBytes(original, changed, 'dataset')).toThrow(
      /publish a new dataset ID/,
    );
  });

  it('names a dataset after all of its content', () => {
    const content = { formatVersion: 7, recordPages: [{ sha256: 'a' }] } as unknown as Parameters<
      typeof contentRevision
    >[0];
    const rebuilt = { ...content, recordPages: [{ sha256: 'b' }] } as unknown as typeof content;

    expect(contentRevision(content)).toMatch(/^[a-f0-9]{12}$/);
    expect(contentRevision({ ...content })).toBe(contentRevision(content));
    expect(contentRevision(rebuilt)).not.toBe(contentRevision(content));
  });

  it('accepts the combined tooltip schema and rejects the ordered-list shape', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gtnh-export-schema-'));
    try {
      const compatible = join(directory, 'compatible.script');
      await writeFile(
        compatible,
        [
          'CREATE MEMORY TABLE PUBLIC.ITEM(ID VARCHAR,TOOLTIP VARCHAR)',
          "INSERT INTO METADATA_ACTIVE_PLUGINS VALUES(0,'THAUMCRAFT')",
        ].join('\n'),
        'utf8',
      );
      await expect(
        validateCombinedTooltipSchema(compatible, ['THAUMCRAFT']),
      ).resolves.toBeUndefined();

      const incompatible = join(directory, 'incompatible.script');
      await writeFile(
        incompatible,
        [
          'CREATE MEMORY TABLE PUBLIC.ITEM(ID VARCHAR)',
          'CREATE MEMORY TABLE PUBLIC.ITEM_TOOLTIP(ITEM_ID VARCHAR,TOOLTIP VARCHAR)',
        ].join('\n'),
        'utf8',
      );
      await expect(validateCombinedTooltipSchema(incompatible)).rejects.toThrow(
        /compatibility patch was not applied/,
      );

      await expect(validateCombinedTooltipSchema(compatible, ['QUEST'])).rejects.toThrow(
        /missing required active plugins: QUEST/,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('retains the final gameplay tooltip line in the browser processor policy', async () => {
    const patch = await readFile(
      join(process.cwd(), 'tools/data-export/patches/browser-catalog-policy.patch'),
      'utf8',
    );

    expect(patch).toContain('for (var i = 1; i < parts.Length; i++)');
    expect(patch).toContain('cleanedPart.Equals("shift"');
    expect(patch).toContain('final line frequently contains real');
  });

  it('rejects NBT-specific item renders that do not match the database path', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gtnh-export-images-'));
    try {
      const script = join(directory, 'nesql-db.script');
      await writeFile(
        script,
        [
          "INSERT INTO ITEM VALUES('generic','item/gregtech/tool~120.png')",
          "INSERT INTO ITEM VALUES('matched','item/gregtech/tool~120~matched.png')",
          "INSERT INTO ITEM VALUES('missing','item/gregtech/tool~120~missing.png')",
        ].join('\n'),
        'utf8',
      );

      const audit = await auditRenderedItemPaths(script, [
        'item/gregtech/tool~120~first-sibling.png',
        'item/gregtech/tool~120~matched.png',
      ]);

      expect(audit).toEqual({
        totalItemPaths: 3,
        missingVariantPaths: 1,
        examples: ['item/gregtech/tool~120~missing.png'],
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('handles dangling quest prerequisites without pinning an individual quest ID', async () => {
    const patch = await readFile(
      join(process.cwd(), 'tools/data-export/patches/combined-tooltips.patch'),
      'utf8',
    );

    expect(patch).toContain('Skipping missing required quest {} referenced by quest {}');
    expect(patch).toContain('findQuestOrNull(requiredQuestId)');
    expect(patch).toContain('com.github.GTNewHorizons:AspectRecipeIndex:');
    expect(patch).toContain('THAUMCRAFT_NEI("aspectrecipeindex")');
    expect(patch).toContain('RenderJob.ofItem(itemStack, item.getImageFilePath())');
    expect(patch).toContain('job.imageFilePath = imageFilePath');
    expect(patch).toContain('return imageFilePath;');
    expect(patch).not.toMatch(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i);
  });

  it('supports both upstream aspect icon providers without pinning an item ID', async () => {
    const patch = await readFile(
      join(process.cwd(), 'tools/data-export/patches/processor-2.9.patch'),
      'utf8',
    );

    expect(patch).toContain('x.mod == "thaumcraftneiplugin"');
    expect(patch).toContain('x.mod == "aspectrecipeindex"');
    expect(patch).toContain('x.internalName == "aspect"');
    expect(patch).toContain('items.TryGetValue(aspectModel.IconId');
    expect(patch).toContain('aspectIcon.touched = true');
    expect(patch).toContain('dbParser = null');
    expect(patch).toContain('GC.WaitForPendingFinalizers()');
    expect(patch).toContain('Managed heap before recipe remaps');
    expect(patch).toContain('Indexed {indexedRecipeCount} current recipes');
    expect(patch).toContain('Matched {matchedRecipeCount} historical recipes');
    expect(patch).toContain('+                var idFrom = ReadString(dataBin, intBuffer, remap)');
    expect(patch).toContain(
      '-                var idFrom = ReadString(dataBin, intBuffer, intBuffer[remap])',
    );
    expect(patch).not.toMatch(/\bi:[A-Za-z0-9:_-]+/);
  });

  it('retains recipe-connected browser items without editing the upstream banlist', async () => {
    const patch = await readFile(
      join(process.cwd(), 'tools/data-export/patches/browser-catalog-policy.patch'),
      'utf8',
    );

    expect(patch).toContain('BrowserCatalogPolicy.RetainRecipeConnectedItems');
    expect(patch).toContain('return false;');
    expect(patch).toContain("PackConverter's existing touched-item pass");
    expect(patch).toContain('i >> IconAtlas.DimensionBits');
    expect(patch).toContain('hasVariantIdentity');
    expect(patch).toContain('if (hasVariantIdentity)');
    expect(patch).toContain('Mutable item renderers must preserve their persisted image path');
    expect(patch).toContain('Console.WriteLine("Unable to find archive entry for " + path)');
    expect(patch).toContain('return null;');
    expect(patch).not.toContain('+                    var positionY = ((i & IconAtlas.YMask)');
    expect(patch).not.toMatch(/\bi:[A-Za-z0-9:_-]+/);
  });

  it('preserves named ore aliases and gives anonymous ingredient groups their own namespace', async () => {
    const patch = await readFile(
      join(process.cwd(), 'tools/data-export/patches/named-ore-dictionaries.patch'),
      'utf8',
    );

    expect(patch).toContain('oreDictNames');
    expect(patch).toContain('MarkOreDictionaryItems');
    expect(patch).toContain('GetRepositoryGroups');
    expect(patch).toContain('id = oreDictNames.FirstOrDefault()');
    expect(patch).toContain('id = "g:" + iid');
    expect(patch).not.toMatch(/\boreIron\b|\boreAnyIron\b/);
  });

  it('publishes a new default while retaining other GTNH versions', () => {
    const existing: VersionsIndex = {
      schemaVersion: 1,
      generatedAt: 'old',
      versions: [
        {
          datasetId: '2.8.0-r1',
          gtnhVersion: '2.8.0',
          revision: '1',
          publishedAt: 'old',
          packManifestUrl: './data/2.8.0-r1/pack-manifest.json',
          catalogBytes: 10,
          offlineBytes: 20,
        },
      ],
    };
    const latest = {
      datasetId: '2.9.0-beta-2-r2',
      gtnhVersion: '2.9.0-beta-2',
      revision: '2',
      publishedAt: 'now',
      packManifestUrl: './data/2.9.0-beta-2-r2/pack-manifest.json',
      catalogBytes: 30,
      offlineBytes: 40,
    };

    expect(
      withPublishedVersion(existing, latest, 'now').versions.map((entry) => entry.datasetId),
    ).toEqual(['2.9.0-beta-2-r2', '2.8.0-r1']);
    const rollout = withPublishedVersion(existing, latest, 'now', 2);
    expect(rollout.rollout).toEqual({ epoch: 2, targetDatasetId: latest.datasetId });
    expect(withPublishedVersion(rollout, latest, 'later').rollout).toEqual(rollout.rollout);
    expect(() => withPublishedVersion(rollout, latest, 'later', 2)).toThrow('greater than');
    expect(() => withPublishedVersion(existing, latest, 'later', -1)).toThrow('positive integer');
  });

  it('keeps the latest version first and players on it when older data is replaced', () => {
    const entry = (gtnhVersion: string, revision: string) => ({
      datasetId: `${gtnhVersion}-v7-${revision}`,
      gtnhVersion,
      revision,
      publishedAt: '',
      packManifestUrl: '',
      catalogBytes: 1,
      offlineBytes: 1,
    });
    let index: VersionsIndex = {
      schemaVersion: 1,
      generatedAt: '',
      rollout: { epoch: 4, targetDatasetId: '2.9.1-v7-old' },
      versions: [entry('2.9.1', 'old'), entry('2.9.0-RC-2', 'old')],
    };
    const publish = (version: string) => {
      const next = entry(version, 'new');
      index = withPublishedVersion(index, next, '', nextRolloutEpoch(index, version));
    };
    publish('2.9.0-RC-2');
    publish('2.9.0');
    expect(index.versions.map(({ datasetId }) => datasetId)).toEqual([
      '2.9.1-v7-old',
      '2.9.0-v7-new',
      '2.9.0-RC-2-v7-new',
    ]);
    expect(index.rollout).toEqual({ epoch: 4, targetDatasetId: '2.9.1-v7-old' });
    publish('2.9.2');
    expect(index.rollout).toEqual({ epoch: 5, targetDatasetId: '2.9.2-v7-new' });
  });

  it('keeps the current format index on format-safe immutable dataset URLs', async () => {
    const index = JSON.parse(
      await readFile(join(process.cwd(), 'public/versions-v7.json'), 'utf8'),
    ) as VersionsIndex;
    expect(index.versions.length).toBeGreaterThan(0);
    expect(
      (await readdir(join(process.cwd(), 'public/data'))).some((name) => name.includes('-v6-')),
    ).toBe(false);
    for (const version of index.versions) {
      expect(version.datasetId).toContain('-v7-');
      expect(version.packManifestUrl).toBe(`./data/${version.datasetId}/pack-manifest.json`);
      const manifest = JSON.parse(
        await readFile(join(process.cwd(), 'public', version.packManifestUrl.slice(2)), 'utf8'),
      ) as { datasetId?: string; formatVersion?: number };
      expect(manifest).toMatchObject({ datasetId: version.datasetId, formatVersion: 7 });
    }
  });

  it('replaces the previous revision for the same GTNH version', () => {
    const existing: VersionsIndex = {
      schemaVersion: 1,
      generatedAt: 'old',
      versions: [
        {
          datasetId: '2.9.0-beta-2-old',
          gtnhVersion: '2.9.0-beta-2',
          revision: 'old',
          publishedAt: 'old',
          packManifestUrl: './data/2.9.0-beta-2-old/pack-manifest.json',
          catalogBytes: 10,
          offlineBytes: 20,
        },
        {
          datasetId: '2.8.0-r1',
          gtnhVersion: '2.8.0',
          revision: '1',
          publishedAt: 'old',
          packManifestUrl: './data/2.8.0-r1/pack-manifest.json',
          catalogBytes: 30,
          offlineBytes: 40,
        },
      ],
    };
    const latest = {
      datasetId: '2.9.0-beta-2-new',
      gtnhVersion: '2.9.0-beta-2',
      revision: 'new',
      publishedAt: 'now',
      packManifestUrl: './data/2.9.0-beta-2-new/pack-manifest.json',
      catalogBytes: 50,
      offlineBytes: 60,
    };

    expect(
      withPublishedVersion(existing, latest, 'now').versions.map((entry) => entry.datasetId),
    ).toEqual(['2.9.0-beta-2-new', '2.8.0-r1']);
  });

  it('replaces an existing immutable identity instead of duplicating the index entry', () => {
    const existing: VersionsIndex = {
      schemaVersion: 1,
      generatedAt: 'old',
      versions: [
        {
          datasetId: 'same',
          gtnhVersion: 'old',
          revision: 'old',
          publishedAt: 'old',
          packManifestUrl: 'old',
          catalogBytes: 1,
          offlineBytes: 1,
        },
      ],
    };
    const replacement = {
      ...existing.versions[0]!,
      gtnhVersion: 'new',
      publishedAt: 'now',
    };

    expect(withPublishedVersion(existing, replacement, 'now').versions).toEqual([replacement]);
  });
});
