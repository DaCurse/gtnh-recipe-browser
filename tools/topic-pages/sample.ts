/**
 * Writes sample pages of topics, chosen by size, into a folder that has the built app:
 * `npm run topics:sample -- <folder>`.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import { readPublishedDataset } from './dataset';
import { captureApp } from './capture';
import { pageBuilder, PICTURE, type TopicPage } from './pages';
import { takePictures } from './pictures';
import { drawnRecipes } from './recipeText';
import { renderPage } from './render';
import { matchSlugs, parseSlugs } from './slugs';
import { describeStructure } from './structureText';
import { findTopics, linkRecipes, TOPIC_GROUPS, type Topic, type TopicGroup } from './topics';
import type * as Text from './text';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** Items evenly spread over a list, with its first and last. */
const spread = <T>(sorted: readonly T[], amount: number): T[] =>
  Array.from(
    { length: amount },
    (_, index) => sorted[Math.round((index * (sorted.length - 1)) / (amount - 1))]!,
  );

/** The text renderer, built like the app, so that both use the same class names. */
async function buildText(): Promise<typeof Text> {
  const work = resolve(root, '.export-work/topic-text');
  await build({
    root,
    configFile: false,
    logLevel: 'warn',
    plugins: [
      {
        name: 'icon-sheets',
        enforce: 'pre',
        // Pages show icons from the sheets themselves.
        load: (id) =>
          id.endsWith('/lib/items/iconCache.ts')
            ? `export const iconSheetKey = ({ sha256 }) => sha256;
              export const readyIconSheet = ({ sha256 }) => './store/icons/' + sha256 + '.webp';
              export const loadIconSheet = readyIconSheet;`
            : undefined,
      },
      svelte(),
    ],
    define: {
      __SHELL_REVISION__: '""',
      __BUILD_DATE__: '""',
      // Pages find the files of the app from the root of the site, which can be a folder.
      'import.meta.env.BASE_URL': '"./"',
    },
    build: {
      ssr: 'tools/topic-pages/text.ts',
      outDir: work,
      emptyOutDir: true,
      copyPublicDir: false,
    },
  });
  return (await import(pathToFileURL(join(work, 'text.js')).href)) as typeof Text;
}

const [folder] = process.argv.slice(2);
if (!folder) throw new Error('Name a folder with the built app');
const data = await readPublishedDataset(join(root, 'public'));
const links = linkRecipes(data);
const topics = findTopics(data, links);
const slugs = parseSlugs(await readFile(new URL('slugs.tsv', import.meta.url), 'utf8'));
const buildPage = pageBuilder(data, links, topics, matchSlugs(topics, slugs.entries));

const ofGroup = (group: TopicGroup) => topics.filter((topic) => topic.group === group);
const structures = new Map(data.multiblocks.map((each) => [each.controller, each.structure]));
const blocks = ({ mainItem }: Topic) => describeStructure(structures.get(mainItem)!).count;
const asked = ({ items }: Topic) => items.reduce((sum, id) => sum + (data.quests.get(id) ?? 0), 0);

const sortedBy = <T>(list: readonly T[], value: (item: T) => number) =>
  list
    .map((item) => [value(item), item] as const)
    .sort(([left], [right]) => left - right)
    .map(([, item]) => item);
const sample = new Map<string, TopicPage>();
for (const topic of spread(sortedBy(ofGroup('multiblocks'), blocks), 10)) {
  const page = buildPage(topic);
  sample.set(page.path, page);
}
for (const group of TOPIC_GROUPS.filter((name) => name !== 'multiblocks'))
  for (const page of spread(
    sortedBy(ofGroup(group).map(buildPage), (each) => JSON.stringify(each.content).length),
    3,
  ))
    sample.set(page.path, page);
// The rest are the ones that quests ask for most.
for (const group of ['materials', 'chemicals', 'components'] as const) {
  const page = sortedBy(ofGroup(group), asked)
    .reverse()
    .map(buildPage)
    .find(({ path }) => !sample.has(path))!;
  sample.set(page.path, page);
}

for (const group of TOPIC_GROUPS) await rm(join(folder, group), { recursive: true, force: true });
const { renderText } = await buildText();
const index = await readFile(join(folder, 'index.html'), 'utf8');
const pages = [...sample.values()].map((page) => ({
  ...page,
  name: data.names.get(page.topic.mainItem)!,
}));
const started = performance.now();
await captureApp(folder, pages, async (page, capture) => {
  const recipes = await drawnRecipes(data, page.content);
  const text = renderText(page.content, recipes, (id) => data.entries.get(id));
  const html = renderPage(page, capture, text, index);
  await mkdir(join(folder, page.path), { recursive: true });
  await writeFile(join(folder, page.path, 'index.html'), html);
  const [size, packed] = [html.length, gzipSync(html).length].map((bytes) => (bytes / 1024) | 0);
  console.log(`${page.path} ${size} KB, ${packed} KB to download`);
});
console.log(`${pages.length} pages in ${((performance.now() - started) / 1000).toFixed(1)} s`);
const pictures = new Map(
  pages.flatMap(({ structure }) => (structure ? [[structure.controller, structure.picture]] : [])),
);
await takePictures(
  join(root, 'public'),
  [...pictures.keys()],
  PICTURE,
  async (controller, bytes) => {
    const file = join(folder, pictures.get(controller)!);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes);
  },
);
