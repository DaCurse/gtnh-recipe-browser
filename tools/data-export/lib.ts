import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { compareGtnhVersions } from '../../src/lib/dataset/datasetVersions';

export interface VersionsIndexEntry {
  datasetId: string;
  gtnhVersion: string;
  revision: string;
  publishedAt: string;
  packManifestUrl: string;
  catalogBytes: number;
  offlineBytes: number;
}

export interface VersionsIndex {
  schemaVersion: 1;
  generatedAt: string;
  versions: VersionsIndexEntry[];
  rollout?: { epoch: number; targetDatasetId: string };
}

/** GTNH 2.8 has older versions of most mods, and neither CropsNH nor the Vending Machine. */
export const isGtnh28 = (version: string): boolean => version.startsWith('2.8.');

export function argumentsMap(args: string[]): Map<string, string> {
  const result = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1];
    if (!key?.startsWith('--') || value === undefined || value.startsWith('--')) {
      throw new Error(`Invalid argument near ${key ?? '<end>'}`);
    }
    result.set(key.slice(2), value);
  }
  return result;
}

export function requiredArgument(args: Map<string, string>, key: string): string {
  const value = args.get(key);
  if (!value) throw new Error(`Missing required argument --${key}`);
  return value;
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function validateCombinedTooltipSchema(
  scriptPath: string,
  requiredPlugins: string[] = [],
): Promise<void> {
  const lines = createInterface({
    input: createReadStream(scriptPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  let itemSchema = '';
  let collectionSchema = false;
  const activePlugins = new Set<string>();
  for await (const line of lines) {
    if (line.startsWith('CREATE MEMORY TABLE PUBLIC.ITEM(')) itemSchema = line;
    if (line.startsWith('CREATE MEMORY TABLE PUBLIC.ITEM_TOOLTIP(')) collectionSchema = true;
    const plugin = /^INSERT INTO METADATA_ACTIVE_PLUGINS VALUES\(\d+,'([^']+)'\)$/.exec(line);
    if (plugin?.[1]) activePlugins.add(plugin[1]);
  }
  lines.close();
  if (!itemSchema) throw new Error('NESQL export has no PUBLIC.ITEM table');
  if (!/\bTOOLTIP\b/.test(itemSchema) || collectionSchema) {
    throw new Error(
      'NESQL tooltip compatibility patch was not applied: expected one TOOLTIP column',
    );
  }
  const missingPlugins = requiredPlugins.filter((plugin) => !activePlugins.has(plugin));
  if (missingPlugins.length > 0) {
    throw new Error(
      `NESQL export is missing required active plugins: ${missingPlugins.join(', ')}`,
    );
  }
}

const UNREADABLE = [
  {
    /** What Chromatic Tooltips puts where it draws a part itself. ItemTooltip.java removes it. */
    pattern: /(?:§|\\u00a7)z\d+(?:§|\\u00a7)z/i,
    what: 'a tooltip with a mark of Chromatic Tooltips',
  },
  {
    /** A line of a Java error report, such as `at mod.Block.getName(Block.java:90)`. */
    pattern: /at [\w.$/-]+\.[\w$<>]+\((?:[\w$-]+\.[a-z]+(?::\d+)?|Native Method|Unknown Source)\)/,
    what: "a mod's error report as text",
  },
];
/** More than either of them is long. */
const OVERLAP = 500;

/** Rejects text with numbers that only the game can turn into a line, and text of a mod that failed. */
export async function assertReadableTooltips(paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    let rest = '';
    for await (const chunk of createReadStream(path, { encoding: 'utf8' })) {
      const text = rest + (chunk as string);
      for (const { pattern, what } of UNREADABLE) {
        const found = pattern.exec(text);
        if (found)
          throw new Error(
            `${basename(path)} has ${what}: ` +
              text.slice(Math.max(0, found.index - 160), found.index + found[0].length),
          );
      }
      rest = text.slice(-OVERLAP);
    }
  }
}

/** Rejects a list of blocks that is missing, or that has nothing to do with the exported items. */
export function assertItemBlocks(
  itemBlocks: readonly string[] | undefined,
  itemTypes: ReadonlySet<string>,
): void {
  if (!itemBlocks?.length) throw new Error('The export does not say which items are blocks');
  if (!itemBlocks.some((name) => itemTypes.has(name)))
    throw new Error('The export names no block that is among its items');
}

export interface RenderedImageAudit {
  totalItemPaths: number;
  missingVariantPaths: number;
  examples: string[];
  /** Registry names of the items, such as `minecraft:stone`. */
  itemTypes: Set<string>;
}

/** The picture, the name and the mod of an item. */
const ITEM_ROW =
  /^INSERT INTO ITEM VALUES\('(?:[^']|'')*','((?:[^']|'')+)','((?:[^']|'')*)',-?\d+,-?\d+,'(?:[^']|'')*',-?\d+,-?\d+,'((?:[^']|'')*)'/;

function itemVariantPrefix(path: string): string | undefined {
  if (!path.startsWith('item/') || !path.endsWith('.png')) return undefined;
  const fileName = path.slice(path.lastIndexOf('/') + 1, -4);
  const firstSeparator = fileName.indexOf('~');
  const lastSeparator = fileName.lastIndexOf('~');
  if (firstSeparator < 0 || firstSeparator === lastSeparator) return undefined;
  return path.slice(0, path.lastIndexOf('~'));
}

export async function auditRenderedItemPaths(
  scriptPath: string,
  archiveEntries: readonly string[],
): Promise<RenderedImageAudit> {
  const exactPaths = new Set(archiveEntries);
  const renderedVariantPrefixes = new Set(
    archiveEntries.map(itemVariantPrefix).filter((path): path is string => path !== undefined),
  );
  const lines = createInterface({
    input: createReadStream(scriptPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  let totalItemPaths = 0;
  let missingVariantPaths = 0;
  const examples: string[] = [];
  const itemTypes = new Set<string>();
  for await (const line of lines) {
    if (!line.startsWith('INSERT INTO ITEM VALUES(')) continue;
    const match = ITEM_ROW.exec(line);
    if (!match) throw new Error(`Cannot read an exported item: ${line.slice(0, 200)}`);
    const path = match[1]!.replaceAll("''", "'");
    itemTypes.add(`${match[3]}:${match[2]}`.replaceAll("''", "'"));
    totalItemPaths++;
    if (exactPaths.has(path)) continue;
    const variantPrefix = itemVariantPrefix(path);
    if (!variantPrefix && renderedVariantPrefixes.has(path.slice(0, -4))) continue;
    missingVariantPaths++;
    if (examples.length < 5) examples.push(path);
  }
  lines.close();
  return { totalItemPaths, missingVariantPaths, examples, itemTypes };
}

/**
 * The epoch that moves returning players to a new release once. New data for a
 * published version has none: players stay on the version they use.
 */
export function nextRolloutEpoch(index: VersionsIndex, gtnhVersion: string): number | undefined {
  const latest = index.versions.every(
    (entry) => compareGtnhVersions(entry.gtnhVersion, gtnhVersion) < 0,
  );
  return latest ? (index.rollout?.epoch ?? 0) + 1 : undefined;
}

export function withPublishedVersion(
  index: VersionsIndex,
  version: VersionsIndexEntry,
  generatedAt: string,
  rolloutEpoch?: number,
): VersionsIndex {
  if (index.schemaVersion !== 1)
    throw new Error(`Unsupported versions index ${index.schemaVersion}`);
  if (
    rolloutEpoch !== undefined &&
    (!Number.isSafeInteger(rolloutEpoch) || rolloutEpoch <= (index.rollout?.epoch ?? 0))
  ) {
    throw new Error('Rollout epoch must be a positive integer greater than the published epoch');
  }
  // A rollout that some players haven't seen yet leads to the new data of its version.
  const target = index.versions.find(
    ({ datasetId }) => datasetId === index.rollout?.targetDatasetId,
  );
  const epoch =
    rolloutEpoch ??
    (target?.gtnhVersion === version.gtnhVersion ? index.rollout?.epoch : undefined);
  return {
    schemaVersion: 1,
    ...(epoch !== undefined
      ? { rollout: { epoch, targetDatasetId: version.datasetId } }
      : index.rollout
        ? { rollout: index.rollout }
        : {}),
    generatedAt,
    // Keep one immutable release per GTNH version, the latest version first: it is
    // the one a new visitor gets.
    versions: [
      version,
      ...index.versions.filter(
        (candidate) =>
          candidate.datasetId !== version.datasetId &&
          candidate.gtnhVersion !== version.gtnhVersion,
      ),
    ].sort((left, right) => compareGtnhVersions(right.gtnhVersion, left.gtnhVersion)),
  };
}

/** Hash of the files in a folder, or of those with a matching path in it. */
export async function directoryDigest(
  root: string,
  included: (path: string) => boolean = () => true,
): Promise<string> {
  const files: string[] = [];
  const visit = async (directory: string, prefix: string) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path, relative);
      else if (entry.isFile() && included(relative)) files.push(relative);
    }
  };
  await visit(root, '');
  files.sort();
  const hash = createHash('sha256');
  for (const relative of files) {
    hash.update(relative);
    hash.update('\0');
    hash.update(await readFile(join(root, relative)));
    hash.update('\0');
  }
  return hash.digest('hex');
}
