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
import { decode } from '@msgpack/msgpack';
import type { PackedGoods, PackedRecipe } from '../../src/lib/dataset/datasetSchema';
import { buildPack } from '../pack-builder/builder';
import { openCompressionCache } from '../pack-builder/compressionCache';
import { decodeFormat5 } from '../pack-builder/decoder';
import { nbtIdentity } from '../../src/lib/items/nbt';
import type { GeneratedPackManifest, ImmutableAsset } from '../pack-builder/manifest';
import type { DecodedRepository } from '../pack-builder/model';
import { readLogicalAsset } from '../pack-builder/recordPages';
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
import type { QuestItemReference } from '../questbook/references';
import { assertSharpIcons } from './icon-sharpness';
import {
  auditRenderedItemPaths,
  directoryDigest,
  validateCombinedTooltipSchema,
  type VersionsIndex,
} from './lib';
import { validateQuestExport, validateQuestGoods, type QuestExportReport } from './quest-items';
import { readSpecialSidecar, validateCropsNhSeedReferences, type SpecialData } from './special';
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
    JSON.stringify(
      retainedGoods([
        await json(special),
        await json(at('browser-nei-special.json')),
        await json(at('browser-quest-items.json')),
      ]),
    ),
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

/** Record counts per recipe type and NEI page, compared between exports. */
export interface ExportSummary {
  items: number;
  fluids: number;
  recipes: Record<string, number>;
  special: Record<string, number>;
}

function count(values: readonly string[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const value of [...values].sort()) result[value] = (result[value] ?? 0) + 1;
  return result;
}

function summarize(repository: DecodedRepository, special: SpecialData): ExportSummary {
  const names = new Map(
    repository.recipeTypes.map((type) => [type.id, `${type.category}/${type.name}`]),
  );
  return {
    items: repository.items.length,
    fluids: repository.fluids.length,
    recipes: count(repository.recipes.map((recipe) => names.get(recipe.recipeTypeId)!)),
    special: count(special.records.map((record) => record.category)),
  };
}

/** The same counts for a dataset in `public`, except its NEI pages. */
export async function publishedSummary(root: string, datasetId: string): Promise<ExportSummary> {
  const manifest = await json<GeneratedPackManifest>(
    join(root, 'public/data', datasetId, 'pack-manifest.json'),
  );
  const read = async (asset: ImmutableAsset): Promise<unknown> =>
    decode(await readLogicalAsset(asset, manifest, join(root, 'public/assets/sha256')));
  const names = new Map<string, string>();
  const goods: string[] = [];
  for (const asset of manifest.catalogAssets) {
    const catalog = (await read(asset)) as {
      goods?: Array<{ id: string }>;
      recipeTypes?: Array<{ id: string; category: string; name: string }>;
    };
    for (const type of catalog.recipeTypes ?? [])
      names.set(type.id, `${type.category}/${type.name}`);
    if (asset.role === 'goods') for (const { id } of catalog.goods ?? []) goods.push(id);
  }
  const recipes: string[] = [];
  for (const asset of manifest.recipeShards)
    for (const recipe of ((await read(asset)) as { recipes: PackedRecipe[] }).recipes)
      recipes.push(names.get(recipe.recipeTypeId)!);
  return {
    items: goods.filter((id) => id.startsWith('i:')).length,
    fluids: goods.filter((id) => id.startsWith('f:')).length,
    recipes: count(recipes),
    special: {},
  };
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
  return lost;
}

function prefixes(manifest: GeneratedPackManifest): SharedPrefixLayout {
  const { schemaVersion, targets } = manifest.sharedLayout;
  return { schemaVersion, targets, ...manifest.sharedLayout.prefixes };
}

async function datasetManifests(root: string): Promise<GeneratedPackManifest[]> {
  const directory = join(root, 'public/data');
  const manifests: GeneratedPackManifest[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const path = join(directory, entry.name, 'pack-manifest.json');
    if (!existsSync(path)) continue;
    const manifest = await json<GeneratedPackManifest>(path);
    if (manifest.formatVersion === 7) manifests.push(manifest);
  }
  return manifests.sort((left, right) => left.datasetId.localeCompare(right.datasetId));
}

/**
 * The partition layout this pack must extend. Datasets already in public/data
 * are the only authority: whatever they use has to stay valid, so the union of
 * their prefixes is the base, and it is checked against every one of them.
 */
export function baseLayout(manifests: readonly GeneratedPackManifest[]): SharedPartitionLayout {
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

function compareVersions(left: string, right: string): number {
  const parts = (value: string) => value.split('-')[0]!.split('.').map(Number);
  const [a, b] = [parts(left), parts(right)];
  for (let index = 0; index < 3; index++)
    if (a[index] !== b[index]) return (a[index] ?? 0) - (b[index] ?? 0);
  // A release candidate comes before its release.
  return Number(!left.includes('-')) - Number(!right.includes('-'));
}

/**
 * Datasets a browser most likely has already: this version, then the one before it.
 * A staged dataset of the earlier version stands in for its active one, because it
 * replaces that one before or together with the new release.
 */
export function reuseCandidates(
  manifests: readonly GeneratedPackManifest[],
  activeIds: readonly string[],
  version: string,
): string[] {
  const isActive = (manifest: GeneratedPackManifest) => activeIds.includes(manifest.datasetId);
  const same = manifests.find((manifest) => manifest.gtnhVersion === version && isActive(manifest));
  const earlier = manifests
    .filter((manifest) => compareVersions(manifest.gtnhVersion, version) < 0)
    .sort(
      (left, right) =>
        compareVersions(right.gtnhVersion, left.gtnhVersion) ||
        Number(isActive(left)) - Number(isActive(right)),
    )[0];
  return [same, earlier].flatMap((manifest) => (manifest ? [manifest.datasetId] : []));
}

/** Staged datasets of this version that were never activated. The next one replaces them. */
export async function supersededPreviews(root: string, version: string): Promise<string[]> {
  const index = await json<VersionsIndex>(join(root, 'public/versions-v7.json'));
  const active = new Set(index.versions.map((entry) => entry.datasetId));
  return (await datasetManifests(root))
    .filter((manifest) => manifest.gtnhVersion === version && !active.has(manifest.datasetId))
    .map((manifest) => manifest.datasetId);
}

export async function packLineage(root: string, version: string) {
  const previews = await supersededPreviews(root, version);
  const manifests = (await datasetManifests(root)).filter(
    (manifest) => !previews.includes(manifest.datasetId),
  );
  const index = await json<VersionsIndex>(join(root, 'public/versions-v7.json'));
  return {
    layout: baseLayout(manifests),
    reuse: reuseCandidates(
      manifests,
      index.versions.map((entry) => entry.datasetId),
      version,
    ),
  };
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
  lineage: { layout: SharedPartitionLayout; reuse: string[] };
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
  const layoutPath = at('shared-layout.json');
  const reusePacks = options.lineage.reuse.map((id) => join(root, 'public/data', id));
  const data = await readFile(dataPath);
  const repository = decodeFormat5(data);
  validateRepository(
    repository,
    await json<QuestExportReport>(join(options.exportDirectory, 'browser-quest-items.json')),
  );
  const special = await readSpecialSidecar(specialDataPath);
  const closeCache = await openCompressionCache(
    join(options.cacheDirectory, 'compression'),
    version,
  );
  await writeFile(
    layoutPath,
    `${JSON.stringify(
      extendSharedLayout(
        options.lineage.layout,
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
          ...(reusePacks.length ? ['--reuse-packs', reusePacks.join(',')] : []),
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
    reusePacks,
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
    summary: summarize(repository, special),
    unlinkedHandlers,
    unlinkedRecipeTypes,
  };
}
