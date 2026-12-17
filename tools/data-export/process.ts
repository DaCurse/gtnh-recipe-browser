#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { access, cp, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { buildPack } from '../pack-builder/builder';
import { decodeFormat5 } from '../pack-builder/decoder';
import { verifyPack } from '../pack-builder/verifier';
import { extendSharedLayout, type SharedPartitionLayout } from '../pack-builder/sharedLayout';
import { expandGtOreSpecialData } from '../pack-builder/specialOreAliases';
import { repairSpecialServiceIcons } from '../pack-builder/specialServiceIcons';
import {
  argumentsMap,
  assertPathMissing,
  combinedRevision,
  directoryDigest,
  findFiles,
  readExportSession,
  requiredArgument,
  sha256File,
  auditRenderedItemPaths,
  validateCombinedTooltipSchema,
} from './lib';
import { readSpecialSidecar, validateCropsNhSeedReferences } from './special';
import { validateQuestExport, validateQuestGoods, type QuestExportReport } from './quest-items';
import type { QuestItemReference } from '../questbook/references';

const python = process.platform === 'win32' ? 'python' : 'python3';

function usage(): string {
  return [
    'Process a private NESQL export into a deterministic GTNH browser pack',
    '',
    'Usage:',
    '  npm run export:process -- --session <export-session.json> [--work-dir <directory>]',
    '    --layout <shared-layout.json> [--reuse-packs <pack-directory,...>]',
    '    [--resume-processed true] [--nei-snapshot <native-handler-snapshot.json>]',
    '',
    'The source exporter and processed input remain ShadowTheAge format-v5.',
    'This command emits and verifies the canonical shared format-7 pack.',
    'Reuse paths are existing format-7 build or published dataset directories whose record pages may be frozen.',
  ].join('\n');
}

function run(command: string, args: string[], cwd?: string, environment?: NodeJS.ProcessEnv): void {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    env: environment ? { ...process.env, ...environment } : process.env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with status ${result.status}`);
}

const rawArguments = process.argv.slice(2);
if (rawArguments.includes('--help') || rawArguments.includes('-h')) {
  console.log(usage());
  process.exit(0);
}
const args = argumentsMap(rawArguments);
const repositoryRoot = process.cwd();
if (args.has('format-version'))
  throw new Error('The source exporter emits format 5 only; --format-version is obsolete');
const sharedLayoutPath = args.get('layout');
if (!sharedLayoutPath) throw new Error('--layout is required for the canonical pack');
const reusePacksArgument = args.get('reuse-packs');
const reusePacks =
  reusePacksArgument === undefined ? [] : reusePacksArgument.split(',').map((path) => path.trim());
if (reusePacks.some((path) => path.length === 0)) {
  throw new Error('--reuse-packs must contain comma-separated pack directories');
}
const baseLayoutPath = resolve(sharedLayoutPath);
const resolvedReusePacks = reusePacks.map((path) => resolve(path));
const sessionPath = resolve(requiredArgument(args, 'session'));
const session = await readExportSession(sessionPath);
const outputWorkDirectory = resolve(args.get('work-dir') ?? session.workDirectory);
const resolvedLayoutPath = join(outputWorkDirectory, 'shared-layout.json');
const resumeProcessed = args.get('resume-processed') === 'true';
const nesqlRoot = join(session.instanceDirectory, '.minecraft/nesql');
const scripts = await findFiles(nesqlRoot, 'nesql-db.script');
if (scripts.length !== 1) {
  throw new Error(`Expected one NESQL database, found ${scripts.length}: ${scripts.join(', ')}`);
}
const nesqlDirectory = dirname(scripts[0]!);
const imageZip = join(nesqlDirectory, 'image.zip');
await access(imageZip);
if ((await stat(scripts[0]!)).size < 100_000_000) {
  throw new Error('NESQL database is unexpectedly small; export may be incomplete');
}
if ((await stat(imageZip)).size < 10_000_000) {
  throw new Error('NESQL image archive is unexpectedly small; export may be incomplete');
}
await validateCombinedTooltipSchema(scripts[0]!, ['THAUMCRAFT']);
const imageEntries = execFileSync('unzip', ['-Z1', imageZip], {
  encoding: 'utf8',
  maxBuffer: 256 * 1024 * 1024,
})
  .split('\n')
  .filter(Boolean);
const imageAudit = await auditRenderedItemPaths(scripts[0]!, imageEntries);
if (imageAudit.missingVariantPaths > 0) {
  throw new Error(
    `NESQL image archive is missing ${imageAudit.missingVariantPaths.toLocaleString()} of ` +
      `${imageAudit.totalItemPaths.toLocaleString()} item renders referenced by the database. ` +
      `The exporter must snapshot image paths before mutable renderers run. Examples: ` +
      imageAudit.examples.join(', '),
  );
}

const sidecarPath = join(nesqlDirectory, 'browser-nei-special.json');
try {
  await access(sidecarPath);
} catch (error) {
  throw new Error(
    `NESQL export is missing ${sidecarPath}; the NEI special-data overlay must emit all requested categories.`,
    { cause: error },
  );
}
// Fail malformed or incomplete special exports before the expensive .NET
// conversion. Cross-checking against processed goods happens during build.
const specialDataPath = join(nesqlDirectory, 'browser-nei-special-enriched.json');
const neiSnapshot = args.get('nei-snapshot');
if (neiSnapshot) {
  const snapshot = JSON.parse(await readFile(resolve(neiSnapshot), 'utf8')) as {
    gtnhVersion?: string;
    retainedBotaniaStacks?: boolean;
  };
  const expectedVersion = snapshot.retainedBotaniaStacks ? snapshot.gtnhVersion : '2.9.0';
  if (!expectedVersion || expectedVersion !== session.gtnhVersion)
    throw new Error('NEI handler snapshot version does not match the export session');
}
run(python, [
  '-B',
  join(repositoryRoot, 'tools/data-export/mob-info.py'),
  '--script',
  scripts[0]!,
  '--sidecar',
  sidecarPath,
  '--images',
  imageZip,
  '--infernal-config',
  join(session.instanceDirectory, '.minecraft/config/InfernalMobs.cfg'),
  '--output',
  specialDataPath,
  ...(neiSnapshot ? ['--nei-snapshot', resolve(neiSnapshot)] : []),
]);
const specialData = await readSpecialSidecar(specialDataPath);
validateCropsNhSeedReferences(specialData);
const questRequestsPath = join(session.workDirectory, 'quest-item-requests.json');
const questReportPath = join(nesqlDirectory, 'browser-quest-items.json');
const questRequests = JSON.parse(await readFile(questRequestsPath, 'utf8')) as {
  references: QuestItemReference[];
};
const questReport = JSON.parse(await readFile(questReportPath, 'utf8')) as QuestExportReport;
validateQuestExport(questRequests.references, questReport, session.gtnhVersion);
console.log(
  `Quest item inventory: ${questReport.references.length} references, ${questReport.references.filter((row) => row.status === 'unavailable').length} explicitly unavailable in the game registry.`,
);

const processedDirectory = join(outputWorkDirectory, 'processed');
const processorDirectory = join(outputWorkDirectory, 'processor');
const firstBuild = join(outputWorkDirectory, 'pack-a');
const secondBuild = join(outputWorkDirectory, 'pack-b');
const finalPack = join(outputWorkDirectory, 'pack');
for (const path of [firstBuild, secondBuild, finalPack]) {
  await assertPathMissing(path, 'Process output');
}
const browserPolicyPatch = join(
  repositoryRoot,
  'tools/data-export/patches/browser-catalog-policy.patch',
);
const namedOreDictionariesPatch = join(
  repositoryRoot,
  'tools/data-export/patches/named-ore-dictionaries.patch',
);
const specialRetentionPatch = join(
  repositoryRoot,
  'tools/data-export/patches/special-retention.patch',
);
const specialRetentionSource = join(
  repositoryRoot,
  'tools/data-export/patches/SpecialRetention.cs',
);
if (!resumeProcessed) {
  await assertPathMissing(processedDirectory, 'Process output');
  await assertPathMissing(processorDirectory, 'Process output');
  await mkdir(processedDirectory, { recursive: true });
  await cp(join(repositoryRoot, 'gtnh@ShadowTheAge/export'), processorDirectory, {
    recursive: true,
  });
  const processorPatch = join(repositoryRoot, 'tools/data-export/patches/processor-2.9.patch');
  run('patch', ['--dry-run', '--batch', '-p1', '-i', processorPatch], processorDirectory);
  run('patch', ['--batch', '-p1', '-i', processorPatch], processorDirectory);
  run('patch', ['--dry-run', '--batch', '-p1', '-i', browserPolicyPatch], processorDirectory);
  run('patch', ['--batch', '-p1', '-i', browserPolicyPatch], processorDirectory);
  run(
    'patch',
    ['--dry-run', '--batch', '-p1', '-i', namedOreDictionariesPatch],
    processorDirectory,
  );
  run('patch', ['--batch', '-p1', '-i', namedOreDictionariesPatch], processorDirectory);
  run('patch', ['--dry-run', '--batch', '-p1', '-i', specialRetentionPatch], processorDirectory);
  run('patch', ['--batch', '-p1', '-i', specialRetentionPatch], processorDirectory);
  await cp(specialRetentionSource, join(processorDirectory, 'SpecialRetention.cs'));
}
const patchedProcessor = await readFile(join(processorDirectory, 'PackPreProcessor.cs'), 'utf8');
const patchedConverter = await readFile(join(processorDirectory, 'PackConverter.cs'), 'utf8');
const patchedDatabaseParser = await readFile(join(processorDirectory, 'DatabaseParser.cs'), 'utf8');
const patchedGenerator = await readFile(join(processorDirectory, 'PackGenerator.cs'), 'utf8');
const patchedItemPolicy = await readFile(join(processorDirectory, 'ItemBanlist.cs'), 'utf8');
const patchedAtlasBuilder = await readFile(join(processorDirectory, 'AtlasBuilder.cs'), 'utf8');
if (
  !patchedProcessor.includes('x.mod == "thaumcraftneiplugin"') ||
  !patchedProcessor.includes('x.mod == "aspectrecipeindex"') ||
  !patchedConverter.includes('items.TryGetValue(aspectModel.IconId') ||
  !patchedGenerator.includes('dbParser = null') ||
  !patchedItemPolicy.includes('BrowserCatalogPolicy.RetainRecipeConnectedItems') ||
  !patchedAtlasBuilder.includes('i >> IconAtlas.DimensionBits') ||
  !patchedAtlasBuilder.includes('hasVariantIdentity') ||
  !patchedAtlasBuilder.includes(
    'Mutable item renderers must preserve their persisted image path',
  ) ||
  !patchedProcessor.includes('for (var i = 1; i < parts.Length; i++)') ||
  !patchedConverter.includes('GetRepositoryGroups()') ||
  !patchedConverter.includes('MarkOreDictionaryItems()') ||
  !patchedConverter.includes('SpecialRetention.Mark') ||
  !patchedConverter.includes('SpecialRetention.MarkOreDictionaries') ||
  !patchedDatabaseParser.includes('DatabasePath') ||
  !(await access(join(processorDirectory, 'SpecialRetention.cs'))
    .then(() => true)
    .catch(() => false))
) {
  throw new Error('Processor compatibility patch did not produce the expected source');
}
const previousData = join(repositoryRoot, 'tests/fixtures/shadowtheage-v5-2.8.0/data.bin');
if (!resumeProcessed) {
  run(
    'dotnet',
    [
      'run',
      '--project',
      join(processorDirectory, 'export.csproj'),
      '--',
      nesqlDirectory,
      '--output',
      processedDirectory,
      '--previous',
      previousData,
    ],
    processorDirectory,
    {
      // Keep transient hash/remap allocations from exhausting a 16 GiB WSL environment.
      // .NET environment-variable percentages use hexadecimal notation: 0x32 = 50%.
      DOTNET_GCHeapHardLimitPercent: '0x32',
    },
  );
}

const dataPath = join(processedDirectory, 'data.bin');
const atlasPath = join(processedDirectory, 'atlas.webp');
const data = await readFile(dataPath);
const atlas = await readFile(atlasPath);
const repository = decodeFormat5(data);
validateQuestGoods(
  questReport,
  new Set(
    [
      ...repository.items,
      ...repository.fluids,
      ...repository.oreDictionaries,
      ...repository.ingredientGroups,
    ].map((goods) => goods.id),
  ),
);
if (repository.items.length < 75_000 || repository.recipes.length < 200_000) {
  throw new Error(
    `Processed repository is unexpectedly small: ${repository.items.length} items, ` +
      `${repository.recipes.length} recipes`,
  );
}
const retainedGtTools = repository.items.filter(
  (item) =>
    item.searchable &&
    item.mod.toLowerCase() === 'gregtech' &&
    item.internalName === 'gt.metatool.01',
);
const craftableGtTools = retainedGtTools.filter((item) => item.productionRecipeIds.length > 0);
if (retainedGtTools.length < 10_000 || craftableGtTools.length < 10_000) {
  throw new Error(
    `Browser retention policy is incomplete: ${retainedGtTools.length} searchable GT tools, ` +
      `${craftableGtTools.length} with production recipes`,
  );
}
const searchableItems = repository.items.filter((item) => item.searchable);
const tooltips = searchableItems.map((item) => item.tooltip ?? '').filter(Boolean);
if (tooltips.length < searchableItems.length * 0.25) {
  throw new Error(
    `Only ${tooltips.length} of ${searchableItems.length} searchable items have tooltips`,
  );
}
if (!tooltips.some((tooltip) => tooltip.includes('<span') || tooltip.includes('§'))) {
  throw new Error('Processed repository has no colored tooltip formatting');
}
if (!tooltips.some((tooltip) => tooltip.includes('\n') || /<br\s*\/?>/i.test(tooltip))) {
  throw new Error('Processed repository has no multiline tooltips');
}

// Extend the published trie using processed records before either deterministic build.
// The source layout stays immutable; the resolved layout is release provenance in the workspace.
const baseLayout = JSON.parse(await readFile(baseLayoutPath, 'utf8')) as SharedPartitionLayout;
const layoutSpecial = expandGtOreSpecialData(
  repairSpecialServiceIcons(specialData, repository),
  repository,
);
const releaseLayout = extendSharedLayout(baseLayout, [repository], [layoutSpecial]);
await writeFile(resolvedLayoutPath, `${JSON.stringify(releaseLayout, null, 2)}\n`);

const sourceRevision = combinedRevision(data, atlas);
const machineCraftersPath = join(outputWorkDirectory, 'machine-crafters.json');
run(python, [
  join(repositoryRoot, 'tools/data-export/machine-crafters.py'),
  '--script',
  scripts[0]!,
  '--output',
  machineCraftersPath,
]);
const options = {
  dataPath,
  atlasPath,
  gtnhVersion: session.gtnhVersion,
  revision: sourceRevision,
  machineCraftersPath,
  ...(specialDataPath ? { specialDataPath } : {}),
};
const buildOptions = {
  ...options,
  layoutPath: resolvedLayoutPath,
  reusePacks: resolvedReusePacks,
};
let neiLinkReport: unknown;
const firstBuildResult = await buildPack({
  ...buildOptions,
  outputDirectory: firstBuild,
  onNeiLinkReport: (report) => {
    neiLinkReport = report;
    console.log(
      `NEI registry: ${report.unlinkedGtHandlers.length} GT handlers without a recipe type, ` +
        `${report.unlinkedRecipeTypes.length} recipe types without a handler.`,
    );
  },
});
if (neiLinkReport !== undefined)
  await writeFile(
    join(outputWorkDirectory, 'nei-link-report.json'),
    `${JSON.stringify(neiLinkReport, null, 2)}\n`,
  );
const datasetId = firstBuildResult.manifest.datasetId;
const revision = firstBuildResult.manifest.revision;
await buildPack({ ...buildOptions, outputDirectory: secondBuild });
const firstDigest = await directoryDigest(firstBuild);
const secondDigest = await directoryDigest(secondBuild);
if (firstDigest !== secondDigest) {
  throw new Error(`Pack output is not deterministic: ${firstDigest} != ${secondDigest}`);
}
const verification = await verifyPack({
  packDirectory: firstBuild,
  dataPath,
  layoutPath: resolvedLayoutPath,
  atlasPath,
  specialDataPath,
  machineCraftersPath,
  spriteSamples: 100,
});
await verifyPack({
  packDirectory: secondBuild,
  dataPath,
  layoutPath: resolvedLayoutPath,
  atlasPath,
  specialDataPath,
  machineCraftersPath,
  spriteSamples: 100,
});
// Windows virus scanners can briefly hold a freshly verified asset open.
await rm(secondBuild, { recursive: true, maxRetries: 20, retryDelay: 500 });
for (let attempt = 0; ; attempt++) {
  try {
    await rename(firstBuild, finalPack);
    break;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (process.platform !== 'win32' || !['EBUSY', 'EPERM'].includes(code ?? '')) throw error;
    if (attempt >= 20) {
      await cp(firstBuild, finalPack, { recursive: true, force: false, errorOnExist: true });
      if ((await directoryDigest(finalPack)) !== firstDigest)
        throw new Error('Copied pack does not match the verified build', { cause: error });
      break;
    }
    await delay(500);
  }
}

const provenance = {
  schemaVersion: 1,
  datasetId,
  gtnhVersion: session.gtnhVersion,
  revision,
  generatedAt: new Date().toISOString(),
  sourceArchive: session.archive,
  ...(neiSnapshot ? { neiSnapshotSha256: await sha256File(resolve(neiSnapshot)) } : {}),
  exporter: session.exporter,
  processor: session.processor,
  browserCatalogPolicy: {
    mode: 'recipe-connected',
    patchSha256: await sha256File(browserPolicyPatch),
  },
  namedOreDictionaries: {
    mode: 'preserve-all-names-and-separate-anonymous-groups',
    patchSha256: await sha256File(namedOreDictionariesPatch),
  },
  toolchains: session.toolchains,
  questItems: {
    requestsSha256: await sha256File(questRequestsPath),
    reportSha256: await sha256File(questReportPath),
    retentionSha256: await sha256File(specialRetentionSource),
    referenceCount: questReport.references.length,
    unavailableCount: questReport.references.filter((row) => row.status === 'unavailable').length,
  },
  previousData: {
    path: 'tests/fixtures/shadowtheage-v5-2.8.0/data.bin',
    sha256: await sha256File(previousData),
  },
  processed: {
    machineCrafters: { sha256: await sha256File(machineCraftersPath) },
    dataBin: { bytes: data.byteLength, sha256: await sha256File(dataPath) },
    atlasWebp: { bytes: atlas.byteLength, sha256: await sha256File(atlasPath) },
  },
  pack: {
    formatVersion: 7,
    sourceFormatVersion: repository.formatVersion,
    sharedLayoutSha256: await sha256File(resolvedLayoutPath),
    baseLayoutSha256: await sha256File(baseLayoutPath),
    reusePacks: resolvedReusePacks,
  },
  deterministicPackSha256: firstDigest,
  verification,
};
await writeFile(
  join(outputWorkDirectory, 'provenance.json'),
  `${JSON.stringify(provenance, null, 2)}\n`,
  { flag: 'wx' },
);
const resultPath = join(outputWorkDirectory, 'process-result.json');
await writeFile(
  resultPath,
  `${JSON.stringify({ datasetId, revision, packDirectory: finalPack, verification }, null, 2)}\n`,
  { flag: 'wx' },
);
console.log(
  JSON.stringify({ result: resultPath, pack: finalPack, datasetId, verification }, null, 2),
);
