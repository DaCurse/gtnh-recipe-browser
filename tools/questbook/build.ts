import { readFile, readdir, mkdir, writeFile, copyFile, unlink } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { encode } from '@msgpack/msgpack';
import sharp from 'sharp';
import { ingredientGroupPreview } from '../../src/lib/catalog/catalogMaterialization';
import {
  prepareStoreCatalog,
  storedDetails,
  storedGroups,
} from '../../src/lib/dataset/store/storeCatalog';
import type { CatalogOrder, DetailsPart, StartPart } from '../../src/lib/dataset/store/storeFormat';
import { openStore, storedVersions } from '../shared-store/storeFiles';
import { readVersionsIndex } from '../shared-store/versionsIndex';
import type { GeneratedPackManifest } from '../pack-builder/manifest';
import { parseMinecraftCodes, restoreMinecraftFormatting } from '../../src/lib/ui/minecraftText';
import type { CatalogEntry } from '../../src/lib/types';
import type { SpecialGoods } from '../../src/lib/special/specialData';
import type { QuestPack, QuestVersion, QuestVersions } from '../../src/lib/questbook/types';
import { questLinkId } from '../../src/lib/questbook/types';
import { parseQuestJson, readQuest, readChapter, type NbtObject, type SourceStack } from './source';
import { nbtIdentity } from '../../src/lib/items/nbt';
import { itemNavigationResolver } from '../../src/lib/items/itemNavigation';
import { writeQuestLinks } from './links';
import { writeNavigationIcons } from './navigationIcons';
import { writeQuestFrames } from './frames';
import { decodeFormat5 } from '../pack-builder/decoder';
import { exportedQuestItems, questStackIdentity } from './exportedItems';

const [
  questVersion,
  modpackPath,
  rendererPath,
  questReportPath,
  questRequestsPath,
  processedDataPath,
  stagedDatasetId,
] = (() => {
  const args = process.argv.slice(2);
  // The export command keeps the release's own quest files next to its report.
  if (args[1] !== '--export') return args;
  const [version, , directory, datasetId] = args;
  if (!directory || !datasetId) throw new Error('--export needs a run directory and a dataset ID');
  const exported = join(directory, 'export');
  return [
    version,
    exported,
    undefined,
    join(exported, 'browser-quest-items.json'),
    join(exported, 'quest-item-requests.json'),
    join(directory, 'processed/data.bin'),
    datasetId,
  ];
})();
const RENDERER_COMMIT = '81109f73cdeee72b26035d7937a170830a5074bf';
const releases = JSON.parse(await readFile('tools/data-export/releases.json', 'utf8')) as Record<
  string,
  { sourceCommit: string }
>;
const sourceCommit =
  questVersion === '2.8.0'
    ? 'c3ba07ccba1b772777f6fc57e53bb70c8547adb7'
    : releases[questVersion ?? '']?.sourceCommit;
if (!questVersion || !modpackPath || !sourceCommit)
  throw new Error(
    'Usage: npm run build:quests -- <version> --export <run directory> <dataset-id>\n' +
      '   or: npm run build:quests -- <version> <pinned modpack checkout> <BetterQuesting checkout> ' +
      '[report requests processed-data [dataset-id]]',
  );
if (Boolean(questReportPath) !== Boolean(questRequestsPath))
  throw new Error('Supply both the quest export report and its source requests');
if (questReportPath && !processedDataPath)
  throw new Error(
    'Native quest builds require the matching processed data.bin for complete NBT identity',
  );
const exportedItems =
  questReportPath && questRequestsPath
    ? await exportedQuestItems(questReportPath, questRequestsPath, questVersion)
    : undefined;
const publicRoot = resolve('public');
// A staged questbook is written elsewhere, so the public one stays as it is.
const outputRoot = resolve(process.env.QUESTBOOK_OUTPUT ?? 'public');
const questFiles = join(modpackPath, rendererPath ? 'config/betterquesting' : 'betterquesting');
const questRoot = join(questFiles, 'DefaultQuests');
const commit = (path: string) =>
  execFileSync('git', ['-C', path, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (rendererPath && commit(modpackPath) !== sourceCommit)
  throw new Error(`Expected the pinned GTNH ${questVersion} source commit`);
if (rendererPath && commit(rendererPath) !== RENDERER_COMMIT)
  throw new Error('Expected the pinned BetterQuesting renderer commit');
if (stagedDatasetId && !/^[\w.-]+-v7-r[\da-f]+$/.test(stagedDatasetId))
  throw new Error('Invalid staged dataset ID');
const versions = await readVersionsIndex(publicRoot);
const datasetId =
  stagedDatasetId ??
  versions.versions.find(({ gtnhVersion }) => gtnhVersion === questVersion)?.datasetId;
const store = join(publicRoot, 'store');
const stored = (await storedVersions(store)).find(
  ({ version }) => version.manifest.datasetId === datasetId,
);
if (!stored) throw new Error(`Missing ${questVersion} item dataset`);
const manifest = stored.version.manifest as (typeof stored)['version']['manifest'] &
  Pick<GeneratedPackManifest, 'source'>;
if (manifest.gtnhVersion !== questVersion)
  throw new Error(`${manifest.datasetId} is not a dataset of GTNH ${questVersion}`);
const { reader, close } = openStore(store, stored.version);
const prepared = prepareStoreCatalog(
  stored.version,
  `https://quest-build.invalid/store/${stored.name}`,
  (await reader.part('start')) as StartPart,
  reader.has('order') ? ((await reader.part('order')) as CatalogOrder) : undefined,
);
const entries = new Map(prepared.resolved.entries.map((entry) => [entry.id, entry]));
// Add the real NBT and the complete tooltip formatting.
for (const { key } of stored.version.parts.filter((part) => part.key.startsWith('details-')))
  for (const [id, detail] of storedDetails((await reader.part(key)) as DetailsPart)) {
    const entry = entries.get(id);
    if (!entry) throw new Error(`Unknown detail entry ${id}`);
    entry.nbt = detail.nbt;
    entry.productionCount = detail.productionCount || undefined;
    entry.usageCount = detail.usageCount || undefined;
    entry.specialProductionCount = detail.specialProductionCount || undefined;
    entry.specialUsageCount = detail.specialUsageCount || undefined;
    entry.rawTooltip = detail.tooltip ?? entry.rawTooltip;
    if (detail.tooltipFormats?.length)
      entry.formattedTooltip = restoreMinecraftFormatting(
        entry.rawTooltip ?? '',
        detail.tooltipFormats,
      );
  }
if (processedDataPath) {
  const data = await readFile(processedDataPath);
  const atlas = await readFile(join(dirname(processedDataPath), 'atlas.png'));
  const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  if (hash(data) !== manifest.source.dataSha256 || hash(atlas) !== manifest.source.atlasSha256)
    throw new Error('Processed NBT source does not match the selected recipe release');
  // Published recipe details omit most raw NBT for size. Use the verified
  // retained export for semantic matching and exact quest presentation.
  for (const item of decodeFormat5(data, { recipes: false }).items) {
    const entry = entries.get(item.id);
    if (!entry) throw new Error(`Processed NBT references an unpublished item: ${item.id}`);
    entry.nbt = item.nbt;
  }
}
for (const { logicalId } of manifest.ingredientGroupShards) {
  const { ingredientGroups } = (await reader.part(logicalId)) as { ingredientGroups: unknown[] };
  for (const group of storedGroups(ingredientGroups)) {
    const entry = entries.get(group.id);
    if (entry) Object.assign(entry, ingredientGroupPreview(group.itemIds, entries));
  }
}
await close();
const baseItems = new Map<string, CatalogEntry[]>();
const registryItems = new Map<string, CatalogEntry[]>();
for (const entry of entries.values()) {
  if (entry.kind !== 'item') continue;
  const key = `${entry.mod}:${entry.internalName}:${entry.damage ?? 0}`;
  const values = baseItems.get(key) ?? [];
  values.push(entry);
  baseItems.set(key, values);
  const registry = `${entry.mod}:${entry.internalName}`;
  const registryValues = registryItems.get(registry) ?? [];
  registryValues.push(entry);
  registryItems.set(registry, registryValues);
}
const used = new Set<string>();
const unresolved = new Map<string, SourceStack>();
const nbtKeys = new Map<string, string>();
const navigationTargets: Record<string, string> = {};
const variants = new Map<string, CatalogEntry>();
const sourceStacks = new Map<SpecialGoods, SourceStack>();
const resolveStack = (stack: SourceStack): SpecialGoods => {
  const exported = exportedItems?.get(questStackIdentity(stack));
  if (exportedItems && !exported)
    throw new Error(
      `Quest stack absent from the native export inventory: ${questStackIdentity(stack)}`,
    );
  const nativeIds =
    exported?.goodsIds ??
    (!exportedItems && !stack.ore && !stack.fluid && !stack.nbt && stack.damage === 32767
      ? registryItems.get(stack.item)?.map((entry) => entry.id)
      : undefined);
  if (nativeIds?.some((id) => !entries.has(id)))
    throw new Error(
      `Quest export report requires a different recipe dataset: ${nativeIds.join(', ')}`,
    );
  for (const id of nativeIds ?? []) used.add(id);
  let id =
    nativeIds?.[0] ??
    (stack.fluid
      ? `f:${stack.item.includes(':') ? stack.item : 'minecraft:' + stack.item}`
      : stack.ore && !exported?.unavailableReason
        ? `o:${stack.ore}`
        : '');
  if (stack.fluid && !entries.has(id))
    id =
      [...entries.values()].find(
        (entry) => entry.kind === 'fluid' && entry.internalName === stack.item,
      )?.id ?? id;
  if (!nativeIds?.length && !stack.fluid && (!stack.ore || exported?.unavailableReason)) {
    const candidates = baseItems.get(`${stack.item}:${stack.damage}`) ?? [];
    let match: CatalogEntry | undefined;
    if (stack.nbt) {
      const wanted = nbtIdentity(stack.nbt);
      match = candidates.find((entry) => {
        if (!entry.nbt) return false;
        let key = nbtKeys.get(entry.id);
        if (!key) {
          key = nbtIdentity(entry.nbt);
          nbtKeys.set(entry.id, key);
        }
        return key === wanted;
      });
    } else match = candidates.find((entry) => !entry.nbt || entry.nbt === '{}');
    id = match?.id ?? '';
  }
  if (!id || !entries.has(id)) {
    const key = JSON.stringify({ ...stack, count: 1 });
    id = `quest-item:${createHash('sha256').update(key).digest('hex').slice(0, 16)}`;
    const base =
      (baseItems.get(`${stack.item}:${stack.damage}`) ?? []).find((entry) => !entry.nbt) ??
      baseItems.get(`${stack.item}:${stack.damage}`)?.[0] ??
      (stack.nbt ? registryItems.get(stack.item)?.find((entry) => entry.damage === 0) : undefined);
    if (base) {
      used.add(base.id);
      variants.set(id, {
        ...base,
        id,
        name: stack.name ? parseMinecraftCodes(stack.name).plainText : base.name,
        icon: base.icon,
        rawName: stack.name ? undefined : base.rawName,
        formattedName: stack.name ? parseMinecraftCodes(stack.name).lines : base.formattedName,
        rawTooltip: undefined,
        tooltip: [],
        nbt: stack.nbt,
        formattedTooltip: stack.lore?.length
          ? parseMinecraftCodes(stack.lore.join('\n')).lines
          : [],
      });
      navigationTargets[id] = base.id;
    } else unresolved.set(id, stack);
  } else used.add(id);
  const tooltipNotes = [
    ...(!exportedItems && unresolved.has(id)
      ? [`No matching item in the original GTNH ${questVersion} catalogue`]
      : []),
    ...(exported?.unavailableReason
      ? [
          exported.unavailableReason === 'empty-ore-dictionary'
            ? `Ore dictionary unavailable in GTNH ${questVersion}: ${stack.ore}`
            : `Quest reference unavailable in GTNH ${questVersion}: ${exported.unavailableReason.replaceAll('-', ' ')}`,
        ]
      : []),
  ];
  const result: SpecialGoods = {
    goodsId: id,
    amount: stack.count,
    ...(!entries.has(id) && !variants.has(id) ? { label: stack.ore || stack.item } : {}),
    ...(nativeIds && nativeIds.length > 1 ? { alternatives: nativeIds } : {}),
    ...(stack.ore && !exported?.unavailableReason ? { oreDictionaryId: id } : {}),
    ...(tooltipNotes.length ? { tooltipNotes } : {}),
  };
  sourceStacks.set(result, stack);
  return result;
};
const sources = new Map<string, NbtObject>();
for (const name of (await readdir(questRoot, { recursive: true }))
  .filter((name) => name.endsWith('.json'))
  .map((name) => name.replaceAll('\\', '/'))
  .sort()) {
  sources.set(
    name.replaceAll('\\', '/'),
    parseQuestJson(await readFile(join(questRoot, name), 'utf8')),
  );
}
const quests = [...sources]
  .filter(([path]) => path.startsWith('Quests/'))
  .map(([, data]) => readQuest(data, resolveStack));
const questIds = new Set(quests.map((quest) => quest.id));
if (questIds.size !== quests.length) throw new Error('Duplicate quest IDs');
const order = (await readFile(join(questRoot, 'QuestLinesOrder.txt'), 'utf8'))
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => questLinkId(line.split(':')[0]));
const chapters = [...sources]
  .filter(([path]) => path.endsWith('/QuestLine.json'))
  .map(([path, data]) => {
    const prefix = dirname(path).replaceAll('\\', '/') + '/';
    const placements = [...sources]
      .filter(([name]) => name.startsWith(prefix) && name !== path)
      .map(([, value]) => value);
    return readChapter(data, placements, resolveStack);
  })
  .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
const missingRequirements = quests.flatMap((quest) =>
  quest.requirements.filter((dependency) => !questIds.has(dependency.id)),
);
const missingPlacements = chapters.flatMap((chapter) =>
  chapter.quests.filter((placement) => !questIds.has(placement.id)),
);
// BQ's database filter ignores deleted quests. Keep prerequisite references for
// inspection, and omit orphan canvas buttons just as CanvasQuestLine does.
for (const chapter of chapters)
  chapter.quests = chapter.quests.filter((placement) => questIds.has(placement.id));
console.log(
  `Upstream references: ${missingRequirements.length} deleted prerequisites; ${missingPlacements.length} orphan placements.`,
);
// Include the actual members of requested ore dictionaries and wildcard groups.
for (const id of used) for (const member of entries.get(id)?.members ?? []) used.add(member);
const navigationDestination = itemNavigationResolver(entries.values());
for (const id of used) {
  const entry = entries.get(id)!;
  const target = navigationDestination(entry);
  if (target !== id && !navigationTargets[id]) {
    navigationTargets[id] = target;
    used.add(target);
  }
}
const items: CatalogEntry[] = [...used].sort().map((id) => {
  const entry = entries.get(id)!;
  if (entry.icon)
    entry.icon = { ...entry.icon, url: './' + new URL(entry.icon.url).pathname.slice(1) };
  return { ...entry, showNbt: Boolean(entry.nbt && entry.nbt !== '{}') };
});
for (const entry of variants.values()) {
  if (entry.icon)
    entry.icon = { ...entry.icon, url: './' + new URL(entry.icon.url).pathname.slice(1) };
  items.push({ ...entry, showNbt: Boolean(entry.nbt && entry.nbt !== '{}') });
}
const assets = join(outputRoot, 'quests/assets');
await mkdir(assets, { recursive: true });
const midnightRoot = join(questFiles, 'resources/midnight');
await writeQuestFrames(
  midnightRoot,
  assets,
  chapters.flatMap((chapter) => chapter.quests),
);
// Renderer artwork and both licenses don't change between releases.
if (rendererPath) {
  await copyFile(join(modpackPath, 'LICENSE'), join(assets, 'GTNH-Modpack-LICENSE.txt'));
  // Checkbox cross and the eyes of ICON_VISIBILITY_NORMAL and _HIDDEN, from PresetIcon.
  const editorIcons = await readFile(
    join(rendererPath, 'src/main/resources/assets/betterquesting/textures/gui/editor_icons.png'),
  );
  for (const [name, left, top, tint] of [
    ['checkbox-cross.png', 160, 16, [1, 0, 0]],
    ['secret-eye.png', 192, 80, [1, 1, 1]],
    ['secret-eye-hidden.png', 224, 80, [1, 1, 1]],
  ] as const)
    await sharp(editorIcons)
      .extract({ left, top, width: 16, height: 16 })
      .linear([...tint], [0, 0, 0])
      .png()
      .toFile(join(assets, name));
  await copyFile(join(rendererPath, 'LICENSE'), join(assets, 'BetterQuesting-LICENSE.txt'));
}
const images: Record<string, string> = {};
const imageSource = 'midnight:textures/gui/guide-nh-pictures/guide-nh-image.png';
const guide = await readFile(join(questFiles, 'resources', imageSource.replace(':', '/'))).catch(
  (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  },
);
if (guide) {
  const filename = `guide-nh-${createHash('sha256').update(guide).digest('hex').slice(0, 12)}.png`;
  await writeFile(join(assets, filename), guide);
  images[imageSource] = `./quests/assets/${filename}`;
}
const pack: QuestPack = {
  schemaVersion: 1,
  version: questVersion,
  sourceCommit,
  rendererCommit: RENDERER_COMMIT,
  quests,
  chapters,
  items,
  images,
  navigationTargets,
};
await writeQuestLinks(pack, entries, sourceStacks, manifest.datasetId, outputRoot);
if (questVersion === '2.9.0' && outputRoot === publicRoot)
  await writeNavigationIcons(entries, publicRoot, manifest.datasetId);
const packed = gzipSync(encode(pack), { level: 9 });
const sha256 = createHash('sha256').update(packed).digest('hex');
await writeFile(join(outputRoot, 'quests', `${sha256}.mpk`), packed);
const version: QuestVersion = {
  id: `quests-${questVersion}-${sha256.slice(0, 12)}`,
  version: questVersion,
  questCount: quests.length,
  chapterCount: chapters.length,
  sourceCommit,
  sha256,
  bytes: packed.length,
  url: `./${sha256}.mpk`,
  encoding: 'gzip',
};
const versionPath = join(outputRoot, 'quests/versions.json');
const previous = JSON.parse(await readFile(versionPath, 'utf8')) as QuestVersions;
const retained = [...previous.versions.filter((row) => row.version !== questVersion), version].sort(
  (a, b) =>
    versions.versions.findIndex((row) => row.gtnhVersion === a.version) -
    versions.versions.findIndex((row) => row.gtnhVersion === b.version),
);
await writeFile(
  versionPath,
  JSON.stringify({ schemaVersion: 1, versions: retained } satisfies QuestVersions, null, 2) + '\n',
);
const retainedFiles = new Set(retained.map((row) => `${row.sha256}.mpk`));
for (const filename of await readdir(join(outputRoot, 'quests')))
  if (/^[a-f0-9]{64}\.mpk$/.test(filename) && !retainedFiles.has(filename))
    await unlink(join(outputRoot, 'quests', filename));
await mkdir('.pack-output', { recursive: true });
await writeFile(
  `.pack-output/quest-unresolved-${questVersion}.json`,
  JSON.stringify([...unresolved.values()], null, 2),
);
const unresolvedAudit = [...unresolved].map(([id, stack]) => {
  const registered = registryItems.get(stack.item) ?? [];
  return {
    id,
    ...stack,
    reason:
      stack.fluid || stack.ore
        ? 'missing-group-or-fluid'
        : registered.length
          ? 'missing-metadata-variant'
          : 'missing-registry-item',
    availableDamageValues: [...new Set(registered.map((entry) => entry.damage ?? 0))].sort(
      (a, b) => a - b,
    ),
    questIconUses: quests.filter((quest) => quest.icon.goodsId === id).length,
  };
});
await writeFile(
  `.pack-output/quest-icon-audit-${questVersion}.json`,
  JSON.stringify(
    {
      unresolved: unresolvedAudit,
      itemsWithoutIcons: items
        .filter((item) => !item.icon)
        .map((item) => ({ id: item.id, name: item.name })),
    },
    null,
    2,
  ),
);
console.log(
  `${quests.length} quests, ${chapters.length} chapters, ${items.length} referenced items, ${packed.length} bytes; ${unresolved.size} unresolved item variants (audit: .pack-output/quest-icon-audit-${questVersion}.json).`,
);
