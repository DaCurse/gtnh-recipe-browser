import { expect, it, vi } from 'vitest';
import { buildCatalogBrowseEntries } from '../src/lib/catalog/catalogVariants';
import { addColorScores, blockColorScores } from '../src/lib/search/blockColorScores';
import {
  buildCatalogSearchDocuments,
  catalogDocumentMatches,
  parseCatalogSearchQuery,
} from '../src/lib/search/catalogSearch';
import type { CatalogEntry } from '../src/lib/types';

const RED = '00000000000000f0';
const LIGHT_BLUE = '000f000000000000';
vi.mock('../src/lib/generated/block-colors.json', () => ({
  default: { sheets: { wool: 'AABAAA' }, profiles: '000f000000000000' + '00000000000000f0' },
}));

const block = (id: string, index: number, more: Partial<CatalogEntry> = {}): CatalogEntry => ({
  id,
  name: 'Wool',
  mod: 'Minecraft',
  kind: 'item',
  numericId: 35,
  color: '#fff',
  glyph: 'x',
  tooltip: [],
  icon: { sha256: 'wool', index } as CatalogEntry['icon'],
  ...more,
});
const entries = [
  block('i:minecraft:wool:14', 0),
  block('i:minecraft:wool:3', 1),
  block('i:minecraft:dye:1', 0, { name: 'Dye', numericId: 4096 }),
  block('f:red', 0, { name: 'Red fluid', kind: 'fluid' }),
  block('i:minecraft:stone:0', 0, { name: 'Stone', icon: undefined }),
];

it('reads the colors of blocks only', async () => {
  expect(await Promise.all(entries.map(blockColorScores))).toEqual([
    RED,
    LIGHT_BLUE,
    undefined,
    undefined,
    undefined,
  ]);
});

it('adds the colors of every variant to documents that were built without them', async () => {
  const catalog = buildCatalogBrowseEntries(entries);
  const exactById = new Map(entries.map((entry) => [entry.id, entry]));
  const documents = buildCatalogSearchDocuments(catalog, entries, exactById);
  const found = (query: string) =>
    documents
      .filter((document) => catalogDocumentMatches(document, parseCatalogSearchQuery(query)))
      .map(({ id }) => id);
  expect(found('~red')).toEqual([]);

  await addColorScores(documents, new Map(catalog.map((entry) => [entry.id, entry])), exactById);
  const wool = catalog.filter(({ name }) => name === 'Wool').map(({ id }) => id);
  expect([...new Set([...found('~red'), ...found('~lightblue')])].sort()).toEqual(wool.sort());
  expect(documents.flatMap(({ members }) => members.map((member) => member.colorScores))).toEqual(
    catalog.flatMap(({ variantIds }) =>
      variantIds.map((id) =>
        id.endsWith(':14') ? RED : id.endsWith(':3') ? LIGHT_BLUE : undefined,
      ),
    ),
  );
  expect(found('~red dye')).toEqual([]);
  expect(found('~green')).toEqual([]);
});

it.each([
  ['~red', true],
  ['wool ~RED', true],
  ['wool !~blue', true],
  ['stone | ~lightblue', true],
  ['red', false],
  ['~', false],
  ['~re', false],
  ['#red $dyeRed', false],
])('knows whether %s needs colors', (query, needsColors) => {
  expect(parseCatalogSearchQuery(query).needsColors).toBe(needsColors);
});
