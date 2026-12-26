import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  SPECIAL_CATEGORY_IDS,
  SpecialDataError,
  canonicalizeSpecialData,
  readSpecialSidecar,
  serializeSpecialData,
  specialDataSha256,
  specialGoodsIds,
  validateCropsNhSeedReferences,
  type SpecialData,
} from '../tools/data-export/special';

const fixturePath = 'tests/fixtures/nei-special-v1/browser-nei-special.json';

async function fixture(): Promise<SpecialData> {
  return readSpecialSidecar(fixturePath, { requireNonEmptyCategories: true });
}

type JsonFixture =
  null | string | boolean | number | JsonFixture[] | { [key: string]: JsonFixture };

function quoteJavaJson(value: string): string {
  let output = '"';
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index]!;
    if (character === '"') output += '\\"';
    else if (character === '\\') output += '\\\\';
    else if (character === '\n') output += '\\n';
    else if (character === '\r') output += '\\r';
    else if (character === '\t') output += '\\t';
    else if (character.charCodeAt(0) < 0x20) {
      output += `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`;
    } else output += character;
  }
  return `${output}"`;
}

function legacyJavaJson(value: JsonFixture): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return quoteJavaJson(value);
  if (typeof value === 'boolean' || typeof value === 'number') return value.toString();
  if (Array.isArray(value)) return `[${value.map((entry) => legacyJavaJson(entry)).join(',')}]`;
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${quoteJavaJson(key)}:${legacyJavaJson(value[key]!)}`)
    .join(',')}}`;
}

function streamedJavaJson(value: JsonFixture): string {
  const chunks: string[] = [];
  const append = (entry: JsonFixture): void => {
    if (entry === null) {
      chunks.push('null');
      return;
    }
    if (typeof entry === 'string') {
      chunks.push(quoteJavaJson(entry));
      return;
    }
    if (typeof entry === 'boolean' || typeof entry === 'number') {
      chunks.push(entry.toString());
      return;
    }
    if (Array.isArray(entry)) {
      chunks.push('[');
      entry.forEach((child, index) => {
        if (index > 0) chunks.push(',');
        append(child);
      });
      chunks.push(']');
      return;
    }
    chunks.push('{');
    Object.keys(entry)
      .sort()
      .forEach((key, index) => {
        if (index > 0) chunks.push(',');
        chunks.push(quoteJavaJson(key), ':');
        append(entry[key]!);
      });
    chunks.push('}');
  };
  append(value);
  chunks.push('\n');
  return chunks.join('');
}

describe('NEI special sidecar contract', () => {
  it('accepts every requested category and preserves rich payloads', async () => {
    const data = await fixture();
    expect(data.categories).toEqual([...SPECIAL_CATEGORY_IDS]);
    expect(new Set(data.records.map((record) => record.category))).toEqual(
      new Set(SPECIAL_CATEGORY_IDS),
    );
    expect(
      data.records.find((record) => record.category === 'meteor-ritual')?.payload,
    ).toMatchObject({
      lpCost: 50000,
      radius: 3,
      reagents: [{ goodsId: 'i:BloodMagic:slate:0', amount: 1, effect: 'stabilize' }],
    });
    expect(
      data.records.find((record) => record.category === 'gt-ore-processing')?.payload,
    ).toMatchObject({
      edges: expect.arrayContaining([
        expect.objectContaining({ machine: 'chemical-bath' }),
        expect.objectContaining({ machine: 'sifting' }),
      ]),
    });
    expect(data.serviceIcons.every((icon) => icon.searchable === false)).toBe(true);
  });

  it('canonicalizes record order, aliases, object keys, and reference arrays', async () => {
    const source = JSON.parse(await readFile(fixturePath, 'utf8')) as Record<string, unknown>;
    const records = source.records as Array<Record<string, unknown>>;
    source.records = [...records].reverse().map((record) => ({
      ...record,
      category: record.category === 'crop-outputs' ? 'crop-output' : record.category,
      goodsIds: [...(record.goodsIds as string[])].reverse(),
    }));
    const first = canonicalizeSpecialData(source);
    const second = canonicalizeSpecialData(JSON.parse(serializeSpecialData(source)) as unknown);
    expect(serializeSpecialData(first)).toBe(serializeSpecialData(second));
    expect(first.records.map((record) => record.id)).toEqual([
      'crop:blazereed',
      'pool:nether-stars',
      'breeding:blazereed',
      'vein:deep-iron',
      'small-ore:certus',
      'meteor:iron-focus',
      'lootbag:common',
      'vending:steel-for-coins',
      'worldgen:forge-chest',
      'ore-processing:iron',
    ]);
    expect(first.records[0]?.goodsIds).toEqual(['i:gregtech:gt.metaitem.01:2816']);
  });

  it('rejects missing categories, unresolved goods, lookups, and service icons', async () => {
    const source = JSON.parse(await readFile(fixturePath, 'utf8')) as Record<string, unknown>;
    const records = source.records as Array<Record<string, unknown>>;
    source.categories = (source.categories as string[]).filter(
      (category) => category !== 'lootbags',
    );
    expect(() => canonicalizeSpecialData(source)).toThrow(
      new SpecialDataError('missing requested category loot-bag'),
    );

    source.categories = [...(source.categories as string[]), 'lootbags'];
    records[0]!.goodsIds = ['i:missing:item:0'];
    expect(() =>
      canonicalizeSpecialData(source, {
        knownGoodsIds: new Set(['i:gregtech:gt.metaitem.01:2816']),
      }),
    ).toThrow(/unresolved goods ID i:missing:item:0/);

    records[0]!.goodsIds = ['i:gregtech:gt.metaitem.01:2816'];
    records[0]!.recipesLookupId = 'special:missing';
    expect(() =>
      canonicalizeSpecialData(source, {
        knownRecipeLookupIds: new Set(['special:crop:blazereed:recipes']),
      }),
    ).toThrow(/unresolved Recipes lookup special:missing/);

    records[0]!.recipesLookupId = 'special:crop:blazereed:recipes';
    records[0]!.serviceIconId = 'service:missing';
    expect(() => canonicalizeSpecialData(source)).toThrow(
      /references unknown icon service:missing/,
    );
  });

  it('rejects duplicate IDs and invalid service-only search state', async () => {
    const source = JSON.parse(await readFile(fixturePath, 'utf8')) as Record<string, unknown>;
    const records = source.records as Array<Record<string, unknown>>;
    source.records = [...records, { ...records[0] }];
    expect(() => canonicalizeSpecialData(source)).toThrow(
      /duplicate special record ID crop:blazereed/,
    );

    source.records = records;
    const icons = source.serviceIcons as Array<Record<string, unknown>>;
    icons[0]!.searchable = true;
    expect(() => canonicalizeSpecialData(source)).toThrow(/searchable must be false/);
  });

  it('rejects empty ore-dictionary references before pack processing', async () => {
    const source = JSON.parse(await readFile(fixturePath, 'utf8')) as Record<string, unknown>;
    const records = source.records as Array<Record<string, unknown>>;
    const vending = records.find((record) => record.category === 'vending-trades')!;
    const payload = vending.payload as Record<string, unknown>;
    const inputs = payload.inputs as Array<Record<string, unknown>>;
    inputs[0]!.oreDictionary = '';
    expect(() => canonicalizeSpecialData(source)).toThrow(
      /oreDictionary must be a non-empty string/,
    );
  });

  it('rejects raw NESQL keys instead of accepting them as browser goods IDs', async () => {
    const source = JSON.parse(await readFile(fixturePath, 'utf8')) as Record<string, unknown>;
    const records = source.records as Array<Record<string, unknown>>;
    records[0]!.goodsIds = ['i~gregtech~gt.metaitem.01~2816'];
    expect(() => canonicalizeSpecialData(source)).toThrow(
      /invalid canonical goods ID i~gregtech~gt\.metaitem\.01~2816/,
    );

    records[0]!.goodsIds = ['f:cropsnh:cropsnh:jagi'];
    expect(() => canonicalizeSpecialData(source)).not.toThrow();
  });

  it('normalizes runtime ore-dictionary IDs to the browser catalog identity', async () => {
    const source = JSON.parse(await readFile(fixturePath, 'utf8')) as Record<string, unknown>;
    const records = source.records as Array<Record<string, unknown>>;
    records[0]!.goodsIds = [...(records[0]!.goodsIds as string[]), 'od~oreIron'];
    const payload = records[0]!.payload as Record<string, unknown>;
    payload.outputs = [{ goodsId: 'od~dustIron', weight: 1 }];

    const data = canonicalizeSpecialData(source);
    expect(data.records[0]!.goodsIds).toContain('o:oreIron');
    expect(data.records[0]!.payload.outputs).toEqual([{ goodsId: 'o:dustIron', weight: 1 }]);
    expect(specialGoodsIds(data)).not.toContain('od~oreIron');
  });

  it('normalizes legacy GT vein weights to per-dimension plugin probabilities', async () => {
    const source = JSON.parse(await readFile(fixturePath, 'utf8')) as Record<string, unknown>;
    const records = source.records as Array<Record<string, unknown>>;
    const vein = records.find((record) => record.category === 'gt-ore-veins')!;
    vein.category = 'gt-ore-vein';
    vein.payload = {
      ...(vein.payload as Record<string, unknown>),
      dimensions: ['Overworld'],
      dimensionChance: { Overworld: 60 },
      weight: 60,
    };
    const second = {
      ...vein,
      id: 'vein:second',
      title: 'Second Vein',
      payload: {
        ...(vein.payload as Record<string, unknown>),
        dimensionChance: { Overworld: 20 },
        weight: 20,
      },
    };
    source.records = [...records, second];
    const data = canonicalizeSpecialData(source);
    const veins = data.records.filter((record) => record.category === 'gt-ore-vein');
    expect(veins).toHaveLength(2);
    expect(veins[0]!.payload.dimensionChance).toEqual({ Overworld: 0.75 });
    expect(veins[1]!.payload.dimensionChance).toEqual({ Overworld: 0.25 });
  });

  it('retains nested goods references and produces a stable sidecar hash', async () => {
    const data = await fixture();
    const goods = specialGoodsIds(data);
    expect(goods).toContain('i:BloodMagic:slate:0');
    expect(goods).toContain('f:gregtech:hydrogen');
    expect(specialDataSha256(data)).toBe(specialDataSha256(JSON.parse(serializeSpecialData(data))));
    expect(serializeSpecialData(data)).toMatch(/\n$/);
    // The digest never builds the whole text, but has to stay the digest of it.
    const digest = (value: unknown) =>
      createHash('sha256').update(serializeSpecialData(value)).digest('hex');
    expect(specialDataSha256(data)).toBe(digest(data));
    const empty = {
      ...data,
      neiHandlers: [],
      gtRecipeCategories: [],
      unlistedGoods: [],
      itemSubtypes: ['minecraft:wool'],
      itemBlocks: ['minecraft:stone', 'minecraft:wool'],
    };
    expect(specialDataSha256(empty)).toBe(digest(empty));
  });

  it('audits CropsNH lookup goods across outputs, pools, and breeding records', async () => {
    const data = await fixture();
    const seed = 'i:cropsnh:genericSeed:0:0000000000000000000000000000000000000000';
    for (const record of data.records) {
      if (['crop-output', 'mutation-pool', 'crop-breeding'].includes(record.category)) {
        record.goodsIds.push(seed);
      }
    }
    expect(() => validateCropsNhSeedReferences(data)).not.toThrow();

    const missing = data.records.find((record) => record.category === 'crop-output')!;
    missing.goodsIds = missing.goodsIds.filter((goodsId) => goodsId !== seed);
    expect(() => validateCropsNhSeedReferences(data)).toThrow(
      /CropsNH records are missing DEFAULT_ANALYZED generic-seed goods IDs: crop:blazereed/,
    );
  });

  it('keeps the maintained overlay outside both read-only upstream submodules', async () => {
    const patch = await readFile('tools/data-export/patches/nei-special-overlay.patch', 'utf8');
    expect(patch).toContain(
      'NeiSpecialOverlay.export(repositoryDirectory, exporterState, activePlugins)',
    );
    expect(patch).toContain('No NEI special-data adapters installed');
    expect(patch).toContain('requireId(searchText, "record search text")');
    expect(patch).toContain('record.put("searchText", searchText)');
    expect(patch).toContain('return browserItemId(item)');
    expect(patch).toContain('MessageDigest.getInstance("SHA-1")');
    expect(patch).toContain('return "f:" + fluid.getModId()');
    expect(patch).toContain('System.getProperty("nesql.special.mod.cropsnh", "2.0.91")');
    expect(patch).toContain('System.getProperty("nesql.special.mod.gregtech", "5.09.54.20")');
    expect(patch).toContain('System.getProperty("nesql.special.mod.AWWayofTime", "1.9.4")');
    expect(patch).toContain('System.getProperty("nesql.special.mod.enhancedlootbags", "1.3.4")');
    expect(patch).toContain('System.getProperty("nesql.special.mod.vendingmachine", "0.4.95")');
    expect(patch).toContain('System.getProperty("nesql.special.mod.neicustomdiagram", "1.8.30")');
    expect(patch).toContain('System.getProperty("nesql.special.mod.Roguelike", "1.6.6-GTNH")');
    expect(patch).toContain('System.getProperty("nesql.special.mod.TwilightForest", "2.7.36")');
    expect(patch).not.toContain('nesql-exporter@ShadowTheAge/');
  });

  it('expects no pages of mods that GTNH 2.8 does not have', async () => {
    const source = structuredClone(await fixture());
    const later = [
      'crop-output',
      'mutation-pool',
      'crop-breeding',
      'vending-trade',
      'worldgen-loot',
    ];
    source.categories = source.categories.filter((category) => !later.includes(category));
    source.records = source.records.filter(({ category }) => !later.includes(category));
    expect(() => canonicalizeSpecialData(source)).toThrow(/missing requested category crop-output/);
    source.sourceVersions.gtnhVersion = '2.8.0';
    expect(() => canonicalizeSpecialData(source)).not.toThrow();
    source.categories = source.categories.filter((category) => category !== 'loot-bag');
    source.records = source.records.filter(({ category }) => category !== 'loot-bag');
    expect(() => canonicalizeSpecialData(source)).toThrow(/missing requested category loot-bag/);
  });

  it('pins and wires the maintained runtime adapter for every special category', async () => {
    const adapter = await readFile('tools/data-export/overlay/RuntimeSpecialAdapter.java', 'utf8');
    for (const category of SPECIAL_CATEGORY_IDS) {
      expect(adapter.replace(/\s+/g, '')).toContain(`category(sink,"${category}"`);
    }
    expect(adapter).toContain('getIndexedModList');
    expect(adapter).toContain('pin.getValue().equals(display)');
    expect(adapter).toContain('implements NeiSpecialOverlay.Adapter');
    expect(adapter).toMatch(/searchText\(\s*"gregtech",\s*"gt-ore-processing"/);
    expect(adapter).toContain('detectPrefix');
    expect(adapter).toContain('getTotalListWeight');
    expect(adapter).toContain('estimatedMeteorAmounts');
    expect(adapter).toContain('dimensionOverrides');
    expect(adapter).toContain('dimensionDisplayGoods');
    expect(adapter).toContain('getDimAbbreviatedName');
    expect(adapter).toContain(
      'dimensionHelper = Class.forName("gtneioreplugin.util.DimensionHelper")',
    );
    expect(adapter).toContain('oreVeinToProbabilityInDimension');
    expect(adapter).toContain('retainMaterialOreDictionary');
    expect(adapter).toContain('getSeedItem');
    expect(adapter).toContain('SeedStats", "DEFAULT_ANALYZED"');
    expect(adapter).toContain('VMItems", "vendingMachine"');
    expect(adapter).toContain('net.minecraft.init.Blocks", "chest"');
    expect(adapter).toContain('worldgenChestIconStack');
    expect(adapter).toContain('payload.put("totalWeight", totalWeight)');
    expect(adapter).not.toContain('"Forge Loot: " + source[1]');
    expect(adapter).not.toContain('"Twilight Loot: " + field.getName()');
    expect(adapter).toContain('StatCollector.translateToLocal');
    expect(adapter).toContain('payload.put("poolId", poolId)');
    expect(adapter).toContain('getSoilsForNEI", true');
    expect(adapter).toContain('getBlocksUnderForNEI", true');
    expect(adapter).toContain('getSubSoilsForNEI", true');
    expect(adapter).toContain('getSubSoilsForNEI", cached');
    expect(adapter).toContain('returned no DEFAULT_ANALYZED seed item');
    expect(adapter).toContain('SmallOreDrops');
    expect(adapter).toContain('recipeChance');
    expect(adapter).toContain('machineLabel');
    expect(adapter).toContain('GameRegistry.findUniqueIdentifierFor');
    expect(adapter).toContain('GameRegistry.findUniqueIdentifierFor failed for registry name');
    expect(adapter).toContain('Skipping unresolvable ItemStack');
    expect(adapter).toContain('if (inputGoods == null || outputGoods == null) return;');
    expect(adapter).toContain('recipeStacks');
    expect(adapter).toContain('hasCompactSlots');
    expect(adapter).toContain('stableTagName');
    expect(adapter).toContain('stableTagValue');
    expect(adapter).toContain('materialPart');
    expect(adapter).toContain('provenanceByKey');
    expect(adapter).toContain('rootCandidates');
    expect(adapter).toContain('outputBelongsTo');
    expect(adapter).toContain('MAX_ORE_GRAPH_EDGES');
    expect(adapter).toContain('GT ore provenance closure recipes=');
    expect(adapter).toContain(
      'if (!oreDictionary.isEmpty()) payload.put("oreDictionary", oreDictionary);',
    );
    expect(adapter).not.toContain('materialByKey');

    const overlay = await readFile('tools/data-export/patches/nei-special-overlay.patch', 'utf8');
    expect(overlay).toContain('serviceIcon.put("goodsId", references.get(0))');
  });

  it('keeps the maintained Java overlay hunk length synchronized', async () => {
    const patch = await readFile('tools/data-export/patches/nei-special-overlay.patch', 'utf8');
    const start = patch.indexOf(
      'diff --git a/src/main/java/com/github/dcysteine/nesql/exporter/special/NeiSpecialOverlay.java',
    );
    expect(start).toBeGreaterThanOrEqual(0);
    const sourcePatch = patch.slice(start);
    const header = sourcePatch.match(/^@@ -0,0 \+1,(\d+) @@$/m);
    expect(header).not.toBeNull();
    const addedLines = sourcePatch
      .split('\n')
      .filter((line) => line.startsWith('+') && !line.startsWith('+++'));
    expect(addedLines).toHaveLength(Number(header?.[1]));
    expect(addedLines.at(-1)).toBe('+}');
  });

  it('emits the nested sourceVersions object required by the sidecar validator', async () => {
    const patch = await readFile('tools/data-export/patches/nei-special-overlay.patch', 'utf8');
    const javaSource = patch
      .split('\n')
      .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
      .map((line) => line.slice(1))
      .join('\n');
    expect(javaSource).toContain('Map<String, Object> SOURCE_VERSIONS');
    expect(javaSource).toContain(
      'versions.put("gtnhVersion", System.getProperty("nesql.special.gtnhVersion"))',
    );
    expect(javaSource).toContain('versions.put("exporter", exporter)');
    expect(javaSource).toContain('versions.put("overlay", overlay)');
    expect(javaSource).toContain('versions.put("mods", mods)');
    expect(javaSource).toContain(
      'exporter.put("repository", "https://github.com/ShadowTheAge/nesql-exporter")',
    );
    expect(javaSource).toContain(
      'exporter.put("commit", "b9279b39f2f439da78eebd70fab272b028947371")',
    );
    expect(javaSource).not.toContain('versions.put("gtnh",');
    expect(javaSource).not.toContain('versions.put("overlay", "nei-special-v1")');
  });

  it('keeps streamed overlay JSON byte-equivalent and atomically replaces the sidecar', async () => {
    const sample: JsonFixture = {
      z: 'quote" slash\\ line\n tab\t control\u0001',
      array: [null, true, 2.5, { b: 'é', a: 'first' }],
      a: 'first',
    };
    const legacy = `${legacyJavaJson(sample)}\n`;
    const streamed = streamedJavaJson(sample);
    expect(streamed).toBe(legacy);
    expect(streamed).toMatch(/^\{"a":"first","array":/);
    expect(streamed).toContain('quote\\" slash\\\\ line\\n tab\\t control\\u0001');

    const patch = await readFile('tools/data-export/patches/nei-special-overlay.patch', 'utf8');
    const javaSource = patch
      .split('\n')
      .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
      .map((line) => line.slice(1))
      .join('\n');
    expect(javaSource).toContain(
      'static void write(Writer output, Object value) throws IOException',
    );
    expect(javaSource).toContain('Json.write(writer, root)');
    expect(javaSource).not.toContain('Json.encode(root)');
    expect(javaSource).not.toContain('new StringBuilder()');
    expect(javaSource).toContain('Files.newBufferedWriter');
    expect(javaSource).toContain('Files.createTempFile');
    expect(javaSource).toContain('StandardCopyOption.ATOMIC_MOVE');
    expect(javaSource).toContain('Files.deleteIfExists(temporary)');
  });

  it('retains sidecar item/fluid and ore-dictionary references before projection', async () => {
    const retention = await readFile('tools/data-export/patches/SpecialRetention.cs', 'utf8');
    expect(retention).toContain('item.touched = true');
    expect(retention).toContain('groupsByName.ContainsKey');
    expect(retention).toContain('references unknown item');
    const patch = await readFile('tools/data-export/patches/special-retention.patch', 'utf8');
    expect(patch).toContain('SpecialRetention.Mark(generator.DatabasePath, items, fluids)');
    expect(patch).toContain(
      'SpecialRetention.MarkOreDictionaries(generator.DatabasePath, igroups)',
    );
  });
});
