import { contentRevision } from '../tools/pack-builder/manifest';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  argumentsMap,
  auditRenderedItemPaths,
  validateCombinedTooltipSchema,
  assertItemBlocks,
  assertReadableTooltips,
  nextRolloutEpoch,
  withPublishedVersion,
  type VersionsIndex,
} from '../tools/data-export/lib';

describe('data export tooling', () => {
  it('parses paired CLI arguments and rejects incomplete input', () => {
    expect(argumentsMap(['--version', '2.9.0-beta-2']).get('version')).toBe('2.9.0-beta-2');
    expect(() => argumentsMap(['--version'])).toThrow(/Invalid argument/);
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
    expect(patch).toContain('(to open guide|for material costs');
  });

  it('rejects NBT-specific item renders that do not match the database path', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gtnh-export-images-'));
    try {
      const script = join(directory, 'nesql-db.script');
      await writeFile(
        script,
        [
          "INSERT INTO ITEM VALUES('generic','item/gregtech/tool~120.png','tool',120,7,'Tool',0,1,'gregtech','','','')",
          "INSERT INTO ITEM VALUES('matched','item/gregtech/tool~120~matched.png','tool',120,7,'Tool',0,1,'gregtech','','','')",
          "INSERT INTO ITEM VALUES('missing','item/gregtech/tool~120~missing.png','tool',120,7,'Tool',0,1,'gregtech','','','')",
          "INSERT INTO ITEM VALUES('quoted','item/misc/wood''sGlass~0.png','wood''sGlass',0,8,'Wood''s Glass',0,64,'misc','','','')",
        ].join('\n'),
        'utf8',
      );

      const audit = await auditRenderedItemPaths(script, [
        'item/gregtech/tool~120~first-sibling.png',
        'item/gregtech/tool~120~matched.png',
        "item/misc/wood'sGlass~0.png",
      ]);

      expect(audit).toEqual({
        totalItemPaths: 4,
        missingVariantPaths: 1,
        examples: ['item/gregtech/tool~120~missing.png'],
        itemTypes: new Set(['gregtech:tool', "misc:wood'sGlass"]),
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('rejects tooltips with a mark that only the game can draw', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gtnh-export-tooltips-'));
    try {
      const write = async (name: string, content: string) => {
        await writeFile(join(directory, name), content, 'utf8');
        return join(directory, name);
      };
      const clean = await write(
        'clean.script',
        'Tier \\u00a7e12\\u00a7r\\u000a\\u00a7zText\\u00a7Z 1303',
      );
      // Longer than one read, with the mark across its end.
      const split = await write('split.json', `${'x'.repeat(65_534)}§z1303§Z`);

      await expect(assertReadableTooltips([clean])).resolves.toBeUndefined();
      await expect(
        assertReadableTooltips([
          clean,
          await write('table.script', 'Name\\u000a\\u00a7Z7\\u00a7z'),
        ]),
      ).rejects.toThrow(/^table\.script has a tooltip with a mark/);
      await expect(assertReadableTooltips([split])).rejects.toThrow(/split\.json/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('rejects the error report of a mod as text', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gtnh-export-errors-'));
    try {
      const check = async (name: string, content: string) => {
        await writeFile(join(directory, name), content, 'utf8');
        return assertReadableTooltips([join(directory, name)]);
      };
      const table =
        "INSERT INTO ITEM VALUES('i:mod:facade:0','ERROR','java.lang.NullPointerException\\u000a\\u0009";

      await expect(
        check(
          'clean.script',
          'Works at night (Tier 2)\\u000aLook at this.block (Block.java)\\u000aat 5.5 (90%)',
        ),
      ).resolves.toBeUndefined();
      await expect(
        check('table.script', `${table}at Launch//mod.Block.func_77653_i(Block.java:90)\\u000a')`),
      ).rejects.toThrow(/^table\.script has a mod's error report as text: .*i:mod:facade:0/);
      for (const line of [
        'at java.base/java.lang.Thread.run(Thread.java:1583)',
        'at mod.Names$Table.<init>(Names.java:7)',
        'at mod.Names$$Lambda/0x0000.get(Unknown Source)',
        'at java.lang.Object.wait(Native Method)',
      ])
        await expect(check('line.json', line), line).rejects.toThrow(/error report/);
      // Across the end of one read.
      await expect(
        check('split.json', `${'x'.repeat(65_516)}at mod.Block.getName(Block.java:90)`),
      ).rejects.toThrow(/^split\.json/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('rejects an export without its blocks', () => {
    const items = new Set(['minecraft:stone', 'minecraft:stick']);

    expect(() => assertItemBlocks(['minecraft:stone', 'other:block'], items)).not.toThrow();
    expect(() => assertItemBlocks(undefined, items)).toThrow(/does not say/);
    expect(() => assertItemBlocks([], items)).toThrow(/does not say/);
    expect(() => assertItemBlocks(['other:block'], items)).toThrow(/no block/);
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

  it('keeps the changes for GTNH 2.8 in step with the shared exporter sources', async () => {
    const patch = await readFile('tools/data-export/patches/gtnh-2.8.patch', 'utf8');
    const overlays = await readdir('tools/data-export/overlay');
    let checked = 0;
    for (const change of patch
      .replaceAll('\r\n', '\n')
      .split(/^diff --git /m)
      .slice(1)) {
      const name = basename(/^--- a\/(.+)$/m.exec(change)![1]!);
      if (!overlays.includes(name)) continue;
      const source = await readFile(`tools/data-export/overlay/${name}`, 'utf8');
      const before = source.replaceAll('\r\n', '\n');
      for (const hunk of change.split(/^@@ .*\n/m).slice(1)) {
        const lines = hunk.split('\n').slice(0, -1);
        const old = lines.filter((line) => /^[ -]/.test(line)).map((line) => line.slice(1));
        expect(before, `${name}\n${hunk}`).toContain(old.join('\n'));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(30);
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
          packManifestUrl: './store/2.8.0-r1.json',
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
      packManifestUrl: './store/2.9.0-beta-2-r2.json',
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

  it('keeps the latest version first and players on their version when data is replaced', () => {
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
    // New data of the latest version moves nobody, but a rollout still leads to it.
    publish('2.9.1');
    expect(index.rollout).toEqual({ epoch: 4, targetDatasetId: '2.9.1-v7-new' });
    publish('2.9.2');
    expect(index.rollout).toEqual({ epoch: 5, targetDatasetId: '2.9.2-v7-new' });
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
          packManifestUrl: './store/2.9.0-beta-2-old.json',
          catalogBytes: 10,
          offlineBytes: 20,
        },
        {
          datasetId: '2.8.0-r1',
          gtnhVersion: '2.8.0',
          revision: '1',
          publishedAt: 'old',
          packManifestUrl: './store/2.8.0-r1.json',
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
      packManifestUrl: './store/2.9.0-beta-2-new.json',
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
