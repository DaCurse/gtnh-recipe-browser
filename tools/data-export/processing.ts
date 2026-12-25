import { existsSync } from 'node:fs';
import {
  cp,
  link,
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type {
  DatasetManifest,
  PackedGoods,
  PackedRecipe,
} from '../../src/lib/dataset/datasetSchema';
import { buildPack } from '../pack-builder/builder';
import { openCompressionCache } from '../pack-builder/compressionCache';
import { decodeFormat5 } from '../pack-builder/decoder';
import { nbtIdentity } from '../../src/lib/items/nbt';
import { MULTIBLOCKS_PART, type MultiblockIndex } from '../../src/lib/multiblocks/format';
import { QUEST_MOBS_PART, type QuestMobIndex } from '../../src/lib/questbook/mobs';
import type { MobPack } from '../mobs/mobPack';
import type { StartPart } from '../../src/lib/dataset/store/storeFormat';
import type { MultiblockReport } from '../multiblocks/recording';
import type { GeneratedPackManifest } from '../pack-builder/manifest';
import type { DecodedRepository } from '../pack-builder/model';
import {
  assertSharedLayoutExtension,
  DEFAULT_SHARED_LAYOUT_TARGETS,
  extendSharedLayout,
  validateSharedLayout,
  type SharedPartitionLayout,
  type SharedPrefixLayout,
} from '../pack-builder/sharedLayout';
import { expandGtOreSpecialData } from '../pack-builder/specialOreAliases';
import { repairSpecialServiceIcons } from '../pack-builder/specialServiceIcons';
import { verifyPack, type VerifyPackResult } from '../pack-builder/verifier';
import { openStore, storedVersions, type StoredVersion } from '../shared-store/storeFiles';
import { readVersionsIndex, stagedVersions } from '../shared-store/versionsIndex';
import type { QuestItemReference } from '../questbook/references';
import { assertSharpIcons } from './icon-sharpness';
import {
  assertItemBlocks,
  assertReadableTooltips,
  auditRenderedItemPaths,
  directoryDigest,
  validateCombinedTooltipSchema,
} from './lib';
import { validateQuestExport, validateQuestGoods, type QuestExportReport } from './quest-items';
import {
  readSpecialSidecar,
  validateCropsNhSeedReferences,
  type NeiHandlerSource,
  type SpecialData,
} from './special';
import { capture, run, type Toolchain } from './toolchain';

const PREVIOUS_DATA = 'tests/fixtures/shadowtheage-v5-2.8.0/data.bin';

/** Applied to a disposable copy of the read-only processor, in this order. */
const PROCESSOR_PATCHES = [
  'processor-2.9.patch',
  'browser-catalog-policy.patch',
  'named-ore-dictionaries.patch',
  'special-retention.patch',
  'processor-speed.patch',
];

/** Complete sources added to, or replacing files of, that copy. */
const PROCESSOR_SOURCES = [
  'tools/data-export/patches/SpecialRetention.cs',
  'tools/data-export/processor/AtlasBuilder.cs',
];

export const PROCESSOR_FILES = [
  ...PROCESSOR_PATCHES.map((name) => `tools/data-export/patches/${name}`),
  ...PROCESSOR_SOURCES,
];

export const SIDECAR_FILES = [
  'tools/data-export/mob-info.py',
  'tools/data-export/nei_registry.py',
  'tools/data-export/nei_handler_data.py',
  'tools/data-export/machine-crafters.py',
];

async function json<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

/** Reject an incomplete game export before anything is derived from it. */
export async function validateExport(
  directory: string,
  version: string,
  toolchain: Toolchain,
): Promise<{ items: number; quests: number; unavailableQuestItems: number }> {
  const script = join(directory, 'nesql-db.script');
  const images = join(directory, 'image.zip');
  if ((await stat(script)).size < 100_000_000)
    throw new Error('The exported tables are unexpectedly small');
  if ((await stat(images)).size < 10_000_000)
    throw new Error('The exported icon archive is unexpectedly small');
  await validateCombinedTooltipSchema(script, ['THAUMCRAFT']);
  const audit = await auditRenderedItemPaths(
    script,
    capture(toolchain, 'unzip', ['-Z1', images]).split(/\r?\n/).filter(Boolean),
  );
  if (audit.missingVariantPaths)
    throw new Error(
      `The icon archive lacks ${audit.missingVariantPaths} of ${audit.totalItemPaths} item icons, ` +
        `for example ${audit.examples.join(', ')}`,
    );
  const native = await json<{ neiRegistry: Pick<SpecialData, 'itemBlocks'> }>(
    join(directory, 'native-nei-handlers.json'),
  );
  assertItemBlocks(native.neiRegistry.itemBlocks, audit.itemTypes);
  await assertReadableTooltips(
    [
      'nesql-db.script',
      'native-nei-handlers.json',
      'browser-nei-special.json',
      'browser-quest-items.json',
      'nei-reference.json',
    ].map((name) => join(directory, name)),
  );
  await assertSharpIcons(images, toolchain);
  const requests = await json<{ references: QuestItemReference[] }>(
    join(directory, 'quest-item-requests.json'),
  );
  const report = await json<QuestExportReport>(join(directory, 'browser-quest-items.json'));
  validateQuestExport(requests.references, report, version);
  return {
    items: audit.totalItemPaths,
    quests: report.references.length,
    unavailableQuestItems: report.references.filter((row) => row.status === 'unavailable').length,
  };
}

/**
 * Goods the special pages need, in the shape SpecialRetention.cs reads. The
 * processor only depends on this list, so a changed page layout that names the
 * same goods does not force the tables and the icon atlas to be rebuilt.
 */
export function retainedGoods(sources: readonly unknown[]): {
  goodsIds: string[];
  dictionaries: Array<{ oreDictionary: string }>;
} {
  const goods = new Set<string>();
  const dictionaries = new Set<string>();
  const addAll = (value: unknown): void => {
    if (Array.isArray(value))
      for (const entry of value) if (typeof entry === 'string') goods.add(entry);
  };
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      const name = key.toLowerCase();
      if (key === 'neiHandlers' && Array.isArray(child))
        for (const handler of child as Array<Record<string, unknown>>) {
          if (typeof handler.iconGoodsId === 'string') goods.add(handler.iconGoodsId);
          addAll(handler.catalystGoodsIds);
        }
      else if (name === 'goodsid' && typeof child === 'string') goods.add(child);
      else if (name === 'goodsids') addAll(child);
      if (
        typeof child === 'string' &&
        (name === 'oredictionary' || name.endsWith('oredictionaryid'))
      )
        dictionaries.add(child);
      visit(child);
    }
  };
  sources.forEach(visit);
  return {
    goodsIds: [...goods].sort(),
    dictionaries: [...dictionaries].sort().map((oreDictionary) => ({ oreDictionary })),
  };
}

/** Project the raw game capture into the data the pack builder consumes. */
export async function buildSidecar(options: {
  root: string;
  exportDirectory: string;
  output: string;
  version: string;
  toolchain: Toolchain;
  /** Items that multiblocks show. The dataset keeps those that the game exported. */
  multiblockItems: readonly string[];
  /** The file that says how Mob Info shows each mob with a model. */
  mobFigures: string;
}): Promise<void> {
  const { root, exportDirectory, output, toolchain } = options;
  const at = (name: string) => join(exportDirectory, name);
  await mkdir(output, { recursive: true });
  const special = join(output, 'special.json');
  await Promise.all([
    run(
      toolchain,
      toolchain.python,
      [
        join(root, 'tools/data-export/mob-info.py'),
        ...['--script', at('nesql-db.script')],
        ...['--sidecar', at('browser-nei-special.json')],
        ...['--images', at('image.zip')],
        ...['--infernal-config', at('InfernalMobs.cfg')],
        ...['--figures', options.mobFigures],
        ...['--nei-snapshot', at('native-nei-handlers.json')],
        ...['--expected-version', options.version],
        ...['--output', special],
      ],
      { log: join(output, 'special.log') },
    ),
    run(toolchain, toolchain.python, [
      join(root, 'tools/data-export/machine-crafters.py'),
      ...['--script', at('nesql-db.script')],
      ...['--output', join(output, 'machine-crafters.json')],
    ]),
  ]);
  validateCropsNhSeedReferences(await readSpecialSidecar(special));
  await writeFile(
    join(output, 'retained.json'),
    JSON.stringify({
      ...retainedGoods([
        await json(special),
        await json(at('browser-nei-special.json')),
        await json(at('browser-quest-items.json')),
      ]),
      multiblockItems: options.multiblockItems,
    }),
  );
}

/** Turn the exported tables and icons into data.bin and one icon atlas. */
export async function runProcessor(options: {
  root: string;
  exportDirectory: string;
  retained: string;
  workDirectory: string;
  output: string;
  toolchain: Toolchain;
  log: string;
}): Promise<void> {
  const { root, workDirectory, toolchain } = options;
  const source = join(workDirectory, 'source');
  const input = join(workDirectory, 'input');
  await rm(workDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  await mkdir(input, { recursive: true });
  await mkdir(options.output, { recursive: true });
  await cp(join(root, 'gtnh@ShadowTheAge/export'), source, {
    recursive: true,
    filter: (path) => !/[\\/](?:bin|obj)$/.test(path),
  });
  for (const name of PROCESSOR_PATCHES)
    await run(
      toolchain,
      'patch',
      ['--batch', '-p1', '-i', join(root, 'tools/data-export/patches', name)],
      { cwd: source },
    );
  for (const path of PROCESSOR_SOURCES)
    await cp(join(root, path), join(source, path.slice(path.lastIndexOf('/') + 1)));
  for (const name of ['nesql-db.script', 'image.zip'])
    await link(join(options.exportDirectory, name), join(input, name)).catch(() =>
      copyFile(join(options.exportDirectory, name), join(input, name)),
    );
  await copyFile(options.retained, join(input, 'browser-nei-special.json'));
  await run(
    toolchain,
    toolchain.dotnet,
    [
      ...['run', '-c', 'Release', '--project', join(source, 'export.csproj'), '--'],
      input,
      ...['--output', options.output],
      ...['--previous', join(root, PREVIOUS_DATA)],
    ],
    // Percentages are hexadecimal: half of the machine's memory at most.
    { cwd: source, log: options.log, environment: { DOTNET_GCHeapHardLimitPercent: '0x32' } },
  );
  await rm(workDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}

/**
 * Items the game calls equal but that were exported under two IDs, because their
 * NBT keys were written in another order. Each copy would show only some of the
 * item's recipes. `ItemNbt.java` gives such stacks one spelling.
 */
export function findSplitItems(
  items: ReadonlyArray<Pick<PackedGoods, 'id' | 'name' | 'nbt'>>,
): string[] {
  const seen = new Map<string, string>();
  const split: string[] = [];
  for (const { id, name, nbt } of items) {
    if (!nbt) continue;
    let identity: string;
    try {
      identity = nbtIdentity(nbt);
    } catch {
      continue; // The game does not escape quotes, so a few texts cannot be read back.
    }
    const key = `${id.slice(0, id.lastIndexOf(':'))} ${identity}`;
    const other = seen.get(key);
    if (other) split.push(`${name}: ${other} and ${id}`);
    else seen.set(key, id);
  }
  return split;
}

function validateRepository(repository: DecodedRepository, quests: QuestExportReport): void {
  validateQuestGoods(
    quests,
    new Set(
      [
        ...repository.items,
        ...repository.fluids,
        ...repository.oreDictionaries,
        ...repository.ingredientGroups,
      ].map((goods) => goods.id),
    ),
  );
  if (repository.items.length < 75_000 || repository.recipes.length < 200_000)
    throw new Error(
      `Processed data is unexpectedly small: ${repository.items.length} items, ` +
        `${repository.recipes.length} recipes`,
    );
  const split = findSplitItems(repository.items);
  if (split.length)
    throw new Error(
      `${split.length} items were exported twice, such as\n${split.slice(0, 5).join('\n')}`,
    );
  const searchable = repository.items.filter((item) => item.searchable);
  const tools = searchable.filter(
    (item) =>
      item.mod.toLowerCase() === 'gregtech' &&
      item.internalName === 'gt.metatool.01' &&
      item.productionRecipeIds.length > 0,
  );
  if (tools.length < 10_000)
    throw new Error(`Only ${tools.length} craftable GregTech tools were kept`);
  const tooltips = searchable.map((item) => item.tooltip ?? '').filter(Boolean);
  if (tooltips.length < searchable.length * 0.25)
    throw new Error(`Only ${tooltips.length} of ${searchable.length} items have tooltips`);
  if (!tooltips.some((tooltip) => tooltip.includes('<span') || tooltip.includes('§')))
    throw new Error('No tooltip kept its colors');
  if (!tooltips.some((tooltip) => tooltip.includes('\n') || /<br\s*\/?>/i.test(tooltip)))
    throw new Error('No tooltip has more than one line');
}

/** Items and fluids that multiblocks show and `data.bin` does not have. */
export async function missingMultiblockGoods(
  dataPath: string,
  { multiblocks, goodsIds }: Pick<MultiblockReport, 'multiblocks' | 'goodsIds'>,
): Promise<{ controllers: string[]; others: string[] }> {
  const { items, fluids } = decodeFormat5(await readFile(dataPath));
  const present = new Set([...items, ...fluids].map(({ id }) => id));
  const shown = new Set(multiblocks.map(({ controller }) => controller));
  return {
    controllers: [...shown].filter((id) => !present.has(id)),
    others: goodsIds.filter((id) => !present.has(id) && !shown.has(id)),
  };
}

/** Without the link the app shows the multiblocks in a tab without NEI's icon and place. */
export function assertMultiblockTabs(
  multiblocks: ReadonlyArray<Pick<MultiblockReport['multiblocks'][number], 'handler'>>,
  tabs: ReadonlyArray<Pick<NeiHandlerSource, 'specialViewTypeId'>>,
): void {
  const linked = new Set(tabs.map(({ specialViewTypeId }) => specialViewTypeId));
  const missing = [...new Set(multiblocks.map(({ handler }) => handler))].filter(
    (handler) => !linked.has(`nei-${handler}`),
  );
  if (missing.length)
    throw new Error(`Multiblocks have no NEI tab: ${missing.join(', ')}. See nei_registry.py`);
}

/** Record counts per recipe type and NEI page, compared between exports. */
export interface ExportSummary {
  items: number;
  fluids: number;
  recipes: Record<string, number>;
  special: Record<string, number>;
  /** Missing in exports from before multiblocks were part of them. */
  multiblocks?: number;
  /** Mobs of quests with a model. Missing in exports from before that. */
  questMobs?: number;
  /** Mobs of Mob Info with a model. */
  infoMobs?: number;
}

function count(values: readonly string[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const value of [...values].sort()) result[value] = (result[value] ?? 0) + 1;
  return result;
}

function summarize(
  repository: DecodedRepository,
  special: SpecialData,
  counts: Pick<ExportSummary, 'multiblocks' | 'questMobs' | 'infoMobs'>,
): ExportSummary {
  const names = new Map(
    repository.recipeTypes.map((type) => [type.id, `${type.category}/${type.name}`]),
  );
  return {
    items: repository.items.length,
    fluids: repository.fluids.length,
    recipes: count(repository.recipes.map((recipe) => names.get(recipe.recipeTypeId)!)),
    special: count(special.records.map((record) => record.category)),
    ...counts,
  };
}

/** The same counts for a version in the store, except its NEI pages. */
export async function storedSummary(store: string, datasetId: string): Promise<ExportSummary> {
  const stored = (await storedVersions(store)).find(
    ({ version }) => version.manifest.datasetId === datasetId,
  );
  if (!stored) throw new Error(`The store has no ${datasetId}`);
  const { reader, close } = openStore(store, stored.version);
  try {
    const { goods, metadata } = (await reader.part('start')) as StartPart;
    const types = metadata.flatMap(
      ({ recipeTypes }) =>
        (recipeTypes ?? []) as Array<{ id: string; category: string; name: string }>,
    );
    const names = new Map(types.map((type) => [type.id, `${type.category}/${type.name}`]));
    const recipes: string[] = [];
    for (const { logicalId } of stored.version.manifest.recipeShards)
      for (const recipe of ((await reader.part(logicalId)) as { recipes: PackedRecipe[] }).recipes)
        recipes.push(names.get(recipe.recipeTypeId)!);
    return {
      items: goods.filter(({ id }) => id.startsWith('i:')).length,
      fluids: goods.filter(({ id }) => id.startsWith('f:')).length,
      recipes: count(recipes),
      special: {},
      multiblocks: reader.has(MULTIBLOCKS_PART)
        ? ((await reader.part(MULTIBLOCKS_PART)) as MultiblockIndex).multiblocks.length
        : 0,
      questMobs: reader.has(QUEST_MOBS_PART)
        ? ((await reader.part(QUEST_MOBS_PART)) as QuestMobIndex).mobs.filter(({ body }) => body)
            .length
        : 0,
    };
  } finally {
    await close();
  }
}

/**
 * Data that shrank since a reference export. A renamed accessor or a handler
 * that failed quietly shows up here instead of in the browser.
 */
export function findRegressions(
  current: ExportSummary,
  reference: ExportSummary,
  tolerance: number,
): string[] {
  const lost: string[] = [];
  const compare = (label: string, now: number, before: number): void => {
    if (now < before * (1 - tolerance) && before - now > 3)
      lost.push(`${label}: ${before} before, ${now} now`);
  };
  compare('items', current.items, reference.items);
  compare('fluids', current.fluids, reference.fluids);
  for (const [name, before] of Object.entries(reference.recipes))
    compare(`recipes of ${name}`, current.recipes[name] ?? 0, before);
  for (const [name, before] of Object.entries(reference.special))
    compare(`NEI pages of ${name}`, current.special[name] ?? 0, before);
  compare('multiblocks', current.multiblocks ?? 0, reference.multiblocks ?? 0);
  compare('mobs of quests', current.questMobs ?? 0, reference.questMobs ?? 0);
  compare('mobs of Mob Info', current.infoMobs ?? 0, reference.infoMobs ?? 0);
  return lost;
}

type LayoutManifest = Pick<GeneratedPackManifest, 'sharedLayout'>;

function prefixes({ sharedLayout }: LayoutManifest): SharedPrefixLayout {
  const { schemaVersion, targets } = sharedLayout;
  return { schemaVersion, targets, ...sharedLayout.prefixes };
}

/**
 * The partition layout this pack must extend. Versions share the parts of the
 * store that have the same prefixes, so the union of the prefixes of every stored
 * version is the base, and it is checked against each of them.
 */
export function baseLayout(manifests: readonly LayoutManifest[]): SharedPartitionLayout {
  const layout: SharedPartitionLayout = {
    schemaVersion: 1,
    targets: { ...(manifests[0]?.sharedLayout.targets ?? DEFAULT_SHARED_LAYOUT_TARGETS) },
    recipeTypes: {},
    goods: [],
    oreDictionaries: [],
    specialViews: {},
    iconOwners: [],
  };
  const merge = (left: readonly string[], right: readonly string[]): string[] =>
    [...new Set([...left, ...right])].sort();
  for (const manifest of manifests) {
    const next = prefixes(manifest);
    layout.goods = merge(layout.goods, next.goods);
    layout.oreDictionaries = merge(layout.oreDictionaries, next.oreDictionaries);
    for (const kind of ['recipeTypes', 'specialViews'] as const)
      for (const [name, values] of Object.entries(next[kind]))
        layout[kind][name] = merge(layout[kind][name] ?? [], values);
  }
  if (!manifests.length) {
    layout.goods = [''];
    layout.oreDictionaries = [''];
  }
  validateSharedLayout(layout);
  for (const manifest of manifests) assertSharedLayoutExtension(prefixes(manifest), layout);
  return layout;
}

/** Staged datasets of this version that were never activated. The next one replaces them. */
export async function supersededPreviews(root: string, version: string): Promise<string[]> {
  const staged = stagedVersions(
    await readVersionsIndex(join(root, 'public')),
    await storedVersions(join(root, 'public/store')),
  );
  return staged
    .map((entry) => entry.version.manifest)
    .filter(({ gtnhVersion }) => gtnhVersion === version)
    .map(({ datasetId }) => datasetId);
}

const storedLayout = ({ version }: StoredVersion) =>
  version.manifest as DatasetManifest & LayoutManifest;

export async function packLayout(root: string, version: string): Promise<SharedPartitionLayout> {
  const previews = await supersededPreviews(root, version);
  return baseLayout(
    (await storedVersions(join(root, 'public/store')))
      .map(storedLayout)
      .filter(({ datasetId }) => !previews.includes(datasetId)),
  );
}

export interface PackResult {
  datasetId: string;
  revision: string;
  verification: VerifyPackResult;
  summary: ExportSummary;
  unlinkedHandlers: string[];
  unlinkedRecipeTypes: string[];
}

export async function buildDataset(options: {
  root: string;
  cacheDirectory: string;
  workDirectory: string;
  exportDirectory: string;
  version: string;
  /** The layout of the stored versions, which this one extends. */
  layout: SharedPartitionLayout;
  /** What `multiblocks.mpk` has. */
  multiblocks: MultiblockReport['multiblocks'];
  /** Mobs with a model in `mobs.mpk`. */
  mobs: MobPack['recorded'];
  /** Hash of the pack builder; a new one is built twice to prove it is deterministic. */
  builderKey: string;
  toolchain: Toolchain;
  log: (message: string) => void;
}): Promise<PackResult> {
  const { root, workDirectory, version } = options;
  const at = (name: string) => join(workDirectory, name);
  const dataPath = at('processed/data.bin');
  const atlasPath = at('processed/atlas.png');
  const specialDataPath = at('sidecar/special.json');
  const machineCraftersPath = at('sidecar/machine-crafters.json');
  const multiblocksPath = at('multiblocks.mpk');
  const mobsPath = at('mobs.mpk');
  const layoutPath = at('shared-layout.json');
  const data = await readFile(dataPath);
  const repository = decodeFormat5(data);
  validateRepository(
    repository,
    await json<QuestExportReport>(join(options.exportDirectory, 'browser-quest-items.json')),
  );
  const special = await readSpecialSidecar(specialDataPath);
  assertMultiblockTabs(options.multiblocks, special.neiHandlers ?? []);
  const closeCache = await openCompressionCache(
    join(options.cacheDirectory, 'compression'),
    version,
  );
  await writeFile(
    layoutPath,
    `${JSON.stringify(
      extendSharedLayout(
        options.layout,
        [repository],
        [expandGtOreSpecialData(repairSpecialServiceIcons(special, repository), repository)],
      ),
    )}\n`,
  );
  options.log('pack: layout ready, building');
  const inputs = {
    dataPath,
    atlasPath,
    specialDataPath,
    machineCraftersPath,
    multiblocksPath,
    mobsPath,
    layoutPath,
  };
  const proof = join(options.cacheDirectory, 'determinism', `${options.builderKey}.json`);
  const repeat = !existsSync(proof);
  const [first, second] = [at('pack-a'), at('pack-b')];
  // A stopped build leaves its staging directory behind.
  const leftovers = (await readdir(workDirectory).catch(() => []))
    .filter((name) => name.startsWith('.pack-'))
    .map(at);
  for (const path of [first, second, ...leftovers])
    await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  if (repeat) options.log('pack: the builder changed, building twice to compare');
  // The second build runs in its own process: nothing it computes can leak into the first.
  const again = repeat
    ? run(
        options.toolchain,
        process.execPath,
        [
          join(root, 'node_modules/tsx/dist/cli.mjs'),
          join(root, 'tools/pack-builder/cli.ts'),
          ...['--data', dataPath, '--atlas', atlasPath, '--gtnh-version', version],
          ...['--output', second, '--layout', layoutPath],
          ...['--special-data', specialDataPath, '--machine-crafters', machineCraftersPath],
          ...['--multiblocks', multiblocksPath, '--mobs', mobsPath],
        ],
        { cwd: root, log: at('logs/repeat-build.log') },
      )
    : undefined;
  // Reported below, once the first build is done.
  again?.catch(() => undefined);
  let unlinkedHandlers: string[] = [];
  let unlinkedRecipeTypes: string[] = [];
  const { manifest } = await buildPack({
    ...inputs,
    gtnhVersion: version,
    outputDirectory: first,
    onNeiLinkReport: (report) => {
      unlinkedHandlers = report.unlinkedGtHandlers.map(String);
      unlinkedRecipeTypes = report.unlinkedRecipeTypes.map(String);
    },
  });
  const cache = await closeCache();
  options.log(`pack: built, ${cache.hits} of ${cache.entries} compressed blocks were unchanged`);
  await again;
  if (repeat) {
    const digests = await Promise.all([directoryDigest(first), directoryDigest(second)]);
    if (digests[0] !== digests[1])
      throw new Error(`Two builds of the same input differ: ${digests.join(' and ')}`);
    await rm(second, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    await mkdir(dirname(proof), { recursive: true });
    await writeFile(proof, `${JSON.stringify({ digest: digests[0], version })}\n`);
  }
  options.log('pack: verifying');
  const verification = await verifyPack({ ...inputs, packDirectory: first, spriteSamples: 100 });
  // Windows virus scanners can hold freshly written files for a moment.
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(first, at('pack'));
      break;
    } catch (error) {
      if (attempt >= 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  return {
    datasetId: manifest.datasetId,
    revision: manifest.revision,
    verification,
    summary: summarize(repository, special, {
      multiblocks: options.multiblocks.length,
      questMobs: options.mobs.quests,
      infoMobs: options.mobs.infos,
    }),
    unlinkedHandlers,
    unlinkedRecipeTypes,
  };
}
