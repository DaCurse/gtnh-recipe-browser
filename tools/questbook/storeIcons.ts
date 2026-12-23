/**
 * Points the icons of the quest files at the shared store. The questbook is
 * built from a format 7 dataset, whose icon sheets the app no longer loads.
 */
import { createHash } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { decode, encode } from '@msgpack/msgpack';
import {
  SHEET_PIXELS,
  findIcon,
  sheetPath,
  type StartPart,
  type StoreVersion,
} from '../../src/lib/dataset/store/storeFormat';
import type {
  QuestGoods,
  QuestLinksData,
  QuestLinksVersions,
} from '../../src/lib/questbook/linksTypes';
import type { QuestPack, QuestVersions } from '../../src/lib/questbook/types';
import type { AssetDescriptor, CatalogEntry } from '../../src/lib/types';
import { iconCells, PublishedDataset } from '../shared-store/published';
import { openStore, storedVersions } from '../shared-store/storeFiles';

type Icon = NonNullable<CatalogEntry['icon']>;
type FindIcon = (entry: CatalogEntry) => Icon;

const isStoreIcon = (icon: Icon) => icon.url.startsWith('./store/');

async function iconFinder(
  publicRoot: string,
  store: string,
  version: StoreVersion,
): Promise<FindIcon> {
  const { reader, close } = openStore(store, version);
  const { goods } = (await reader.part('start')) as StartPart;
  await close();
  const numbers = new Map(goods.map(({ id, icon }) => [id, icon]));
  const dataset = await PublishedDataset.open(publicRoot, version.manifest.datasetId);
  const cellOf = iconCells(dataset);
  // A stack that only the questbook has shows the icon of a listed item.
  const owners = new Map<string, number>();
  for (const { id, icon } of await dataset.goods()) {
    const number = numbers.get(id);
    if (icon && typeof number === 'number') owners.set(cellOf(icon), number);
  }
  return ({ id, icon }) => {
    const number = numbers.get(id) ?? owners.get(`${icon!.sha256}:${icon!.index}`);
    if (typeof number !== 'number') throw new Error(`The store has no icon of ${id}`);
    const { sheet, index } = findIcon(version, number);
    return {
      ...icon!,
      id: `icons-${sheet.first}`,
      url: `./store/${sheetPath(sheet)}`,
      columns: SHEET_PIXELS / version.iconSize,
      index,
      sha256: sheet.sha256,
      bytes: sheet.bytes,
    };
  };
}

/** Rewrites the quest files whose icons are still those of a format 7 dataset. */
export async function useStoreIcons(questDirectory: string, publicRoot: string): Promise<void> {
  const store = join(publicRoot, 'store');
  const stored = await storedVersions(store);
  const json = async <T>(name: string) =>
    JSON.parse(await readFile(join(questDirectory, name), 'utf8')) as T;
  const read = async <T>(url: string) =>
    decode(gunzipSync(await readFile(join(questDirectory, url)))) as T;
  const replaced = new Set<string>();
  const write = async (value: unknown, extension: string, previous: string) => {
    const bytes = gzipSync(encode(value), { level: 9 });
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const url = `./${sha256}${extension}`;
    await writeFile(join(questDirectory, url), bytes);
    if (url !== previous) replaced.add(previous);
    return { url, sha256, bytes: bytes.length };
  };
  const books = await json<QuestVersions>('versions.json');
  const links = await json<QuestLinksVersions>('links-versions.json');
  for (const link of links.versions) {
    const root = await read<QuestLinksData>(link.root.url);
    if (!root.items.some(({ icon }) => icon && !isStoreIcon(icon))) continue;
    const found = stored.find(({ version }) => version.manifest.datasetId === link.recipeDatasetId);
    if (!found) throw new Error(`The store has no ${link.recipeDatasetId}`);
    const find = await iconFinder(publicRoot, store, found.version);
    const withIcons = (items: readonly CatalogEntry[]) =>
      items.map((item) => (item.icon ? { ...item, icon: find(item) } : item));
    const asset = async (value: unknown, previous: AssetDescriptor): Promise<AssetDescriptor> => {
      const file = await write(value, '.links.mpk', previous.url);
      return { ...previous, id: `quest-links-${file.sha256.slice(0, 12)}`, ...file };
    };
    if (!root.goods) throw new Error(`Build the ${link.version} questbook again`);
    const goods = await read<QuestGoods>(root.goods.url);
    link.root = await asset(
      {
        ...root,
        items: withIcons(root.items),
        goods: await asset({ ...goods, items: withIcons(goods.items) }, root.goods),
      },
      link.root,
    );
    const book = books.versions.find(({ version }) => version === link.version);
    if (!book) throw new Error(`Missing the ${link.version} questbook`);
    const pack = await read<QuestPack>(book.url);
    const file = await write({ ...pack, items: withIcons(pack.items) }, '.mpk', book.url);
    Object.assign(book, file, { id: `quests-${book.version}-${file.sha256.slice(0, 12)}` });
    console.log(`${link.version}: the quests use the icons of the store`);
  }
  for (const [name, value] of [
    ['versions.json', books],
    ['links-versions.json', links],
  ] as const)
    await writeFile(join(questDirectory, name), `${JSON.stringify(value, null, 2)}\n`);
  for (const url of replaced) await unlink(join(questDirectory, url));
}
