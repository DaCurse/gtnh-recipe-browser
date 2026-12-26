#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { isGtnh28 } from './lib';

const USAGE = `List the NEI tabs nobody has compared with the game yet.

  npm run nei:review -- <version> [--save]

Compare each listed tab first (docs/nei-tab-checklist.md).

  --save   Keep the game's pictures of the listed tabs in tests/nei-reference
           and mark those tabs as compared
`;

/** The game's own pictures of every tab that was compared with the browser. */
export const REFERENCE_DIRECTORY = 'tests/nei-reference';

interface Handler {
  class: string;
  tabName: string;
  overlayIdentifier?: string;
  orderKey?: string;
  handlerId: string;
  hidden?: boolean;
  [fact: string]: unknown;
}

interface Picture {
  class: string;
  tabName: string;
  overlayIdentifier?: string;
  handlerId: string;
  page: number;
  file: string;
  error?: string;
}

interface ReferenceIndex {
  schemaVersion: 1;
  /** Every layout that was compared; GTNH versions can differ. Pictures show one of them. */
  tabs: Record<string, { layouts: string[]; pages: Array<{ page: number; picture: string }> }>;
}

export interface TabToReview {
  id: string;
  name: string;
  reason: 'new' | 'changed';
  layout: string;
}

/** What NEI knows about how a tab is drawn. Other values mean another page design. */
const LAYOUT_FACTS = [
  'width',
  'height',
  'yShift',
  'guiTexture',
  'drawBackgroundOwner',
  'drawExtrasOwner',
  'drawForegroundOwner',
] as const;

const hash = (value: string | Uint8Array) =>
  createHash('sha256').update(value).digest('hex').slice(0, 16);

const tabId = (tab: Handler) =>
  [tab.class, tab.orderKey || tab.overlayIdentifier || tab.handlerId, tab.tabName].join('|');

function layoutOf(handler: Handler): string {
  return hash(JSON.stringify(LAYOUT_FACTS.map((fact) => handler[fact] ?? null)));
}

export function findTabsToReview(
  handlers: readonly Handler[],
  reviewed: ReferenceIndex,
): TabToReview[] {
  const tabs = new Map<string, TabToReview>();
  for (const handler of handlers) {
    if (handler.hidden) continue;
    const id = tabId(handler);
    const layout = layoutOf(handler);
    const known = reviewed.tabs[id];
    if (!known?.layouts.includes(layout) && !tabs.has(id))
      tabs.set(id, { id, name: handler.tabName, reason: known ? 'changed' : 'new', layout });
  }
  return [...tabs.values()];
}

async function readReviewed(root: string): Promise<ReferenceIndex> {
  const file = join(root, REFERENCE_DIRECTORY, 'index.json');
  if (!existsSync(file)) return { schemaVersion: 1, tabs: {} };
  return JSON.parse(await readFile(file, 'utf8')) as ReferenceIndex;
}

async function readHandlers(exportDirectory: string): Promise<Handler[]> {
  const snapshot = JSON.parse(
    await readFile(join(exportDirectory, 'native-nei-handlers.json'), 'utf8'),
  ) as { neiRegistry: { handlers: Handler[] } };
  return snapshot.neiRegistry.handlers;
}

export async function tabsToReview(root: string, exportDirectory: string): Promise<TabToReview[]> {
  return findTabsToReview(await readHandlers(exportDirectory), await readReviewed(root));
}

/**
 * Keep one copy of each picture, and only the pictures a tab still uses. GTNH 2.8 leaves the
 * pictures of later versions alone, and adds those of tabs that have none.
 */
async function save(
  root: string,
  exportDirectory: string,
  tabs: TabToReview[],
  version: string,
): Promise<void> {
  const directory = join(root, REFERENCE_DIRECTORY);
  await mkdir(directory, { recursive: true });
  const handlers = await readHandlers(exportDirectory);
  const pictures = JSON.parse(
    await readFile(join(exportDirectory, 'nei-pages/index.json'), 'utf8'),
  ) as Picture[];
  const reviewed = await readReviewed(root);
  const pages = new Map<string, ReferenceIndex['tabs'][string]['pages']>();
  const kept = (id: string) => (isGtnh28(version) && reviewed.tabs[id]?.pages) || undefined;
  const wanted = new Set(tabs.map(({ id }) => id).filter((id) => !kept(id)?.length));
  await Promise.all(
    pictures.map(async (picture) => {
      const handler = handlers.find(
        (candidate) =>
          candidate.class === picture.class &&
          candidate.tabName === picture.tabName &&
          candidate.overlayIdentifier === picture.overlayIdentifier &&
          candidate.handlerId === picture.handlerId,
      );
      if (!handler || picture.error || !wanted.has(tabId(handler))) return;
      const image = await sharp(join(exportDirectory, 'nei-pages', picture.file))
        .webp({ lossless: true, effort: 6 })
        .toBuffer();
      const name = `${hash(image)}.webp`;
      await writeFile(join(directory, name), image);
      const id = tabId(handler);
      const list = pages.get(id) ?? [];
      if (!list.length) pages.set(id, list);
      list.push({ page: picture.page, picture: name });
    }),
  );
  for (const { id, layout } of tabs)
    reviewed.tabs[id] = {
      layouts: [...(reviewed.tabs[id]?.layouts ?? []), layout].sort(),
      pages: (pages.get(id) ?? kept(id) ?? []).sort(
        (left, right) => left.page - right.page || left.picture.localeCompare(right.picture),
      ),
    };
  reviewed.tabs = Object.fromEntries(
    Object.entries(reviewed.tabs).sort(([left], [right]) => (left < right ? -1 : 1)),
  );
  await writeFile(join(directory, 'index.json'), `${JSON.stringify(reviewed, null, 1)}\n`);
  const used = new Set(
    Object.values(reviewed.tabs).flatMap((tab) => tab.pages.map(({ picture }) => picture)),
  );
  for (const file of await readdir(directory))
    if (file.endsWith('.webp') && !used.has(file)) await rm(join(directory, file));
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { save: { type: 'boolean', default: false } },
  });
  const version = positionals[0];
  if (!version || positionals.length !== 1) {
    console.log(USAGE);
    return 2;
  }
  const root = process.cwd();
  const exportDirectory = join(root, '.export-work/runs', version, 'export');
  const tabs = await tabsToReview(root, exportDirectory);
  for (const { id, name, reason } of tabs) console.log(`${reason.padEnd(8)}${name}  (${id})`);
  if (!tabs.length) console.log(`Every NEI tab of ${version} has been compared with the game.`);
  else if (values.save) {
    await save(root, exportDirectory, tabs, version);
    console.log(`Marked ${tabs.length} tabs as compared in ${REFERENCE_DIRECTORY}.`);
  } else console.log(`${tabs.length} tabs still need a comparison with the game.`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main();
