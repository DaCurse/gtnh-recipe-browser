/**
 * Writes the pages of all topics, the glossary and the sitemap into the folder of the
 * built app: `npm run topics:build`. With `-- <folder> materials/steel …` it writes only those
 * topics, to look at.
 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build } from 'vite';
import { GLOSSARY, TOPIC_GROUPS } from '../../src/lib/topics/topicGroups';
import { captureApp } from './capture';
import { readPublishedDataset } from './dataset';
import {
  forwardToItem,
  forwardToList,
  glossary,
  goneTopic,
  groupList,
  sitemap,
  type ListPage,
} from './lists';
import { pageBuilder, PICTURE } from './pages';
import { takePictures } from './pictures';
import { drawnRecipes } from './recipeText';
import { renderListPage, renderPage, SITE } from './render';
import { writeReport } from './report';
import { matchSlugs, parseSlugs, slugPath } from './slugs';
import type * as Text from './text';
import { chooseTopics, linkRecipes } from './topics';
import { pageSizes, verifyPages } from './verify';

const root = fileURLToPath(new URL('../../', import.meta.url));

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

const [folder = join(root, 'dist'), ...only] = process.argv.slice(2);
const started = performance.now();
const log = (text: string) =>
  console.log(`${((performance.now() - started) / 1000).toFixed(0).padStart(4)} s  ${text}`);
const save = async (file: string, content: string | Uint8Array) => {
  await mkdir(dirname(join(folder, file)), { recursive: true });
  await writeFile(join(folder, file), content);
};

const index = await readFile(join(folder, 'index.html'), 'utf8');
const data = await readPublishedDataset(join(root, 'public'));
const links = linkRecipes(data);
const { entries } = parseSlugs(await readFile(new URL('slugs.tsv', import.meta.url), 'utf8'));
const { topics, leftOut } = chooseTopics(data, links, entries);
const slugs = matchSlugs(topics, entries);
const unlisted = topics.filter((topic) => !slugs.has(topic));
if (unlisted.length)
  throw new Error(`Run "npm run topics". No address: ${unlisted.map(({ name }) => name).join()}`);
const all = topics.map(pageBuilder(data, links, topics, slugs));
const unknown = only.filter((path) => !all.some((page) => page.path === `${path}/`));
if (unknown.length) throw new Error(`No topics: ${unknown.join(', ')}`);
const pages = all
  .filter(({ path }) => !only.length || only.includes(path.slice(0, -1)))
  .map((page) => ({ ...page, name: data.names.get(page.topic.mainItem)! }));
log(`${pages.length} topics of GTNH ${data.gtnhVersion}`);

for (const written of [GLOSSARY, ...TOPIC_GROUPS])
  await rm(join(folder, written), { recursive: true, force: true });
const { renderText, renderList } = await buildText();
const lists = [glossary(all, data), ...TOPIC_GROUPS.map((group) => groupList(group, all, data))];
// Only a build that reports has it.
const reporter = (await readdir(join(folder, 'assets'))).find((name) =>
  /^glossary-[\w-]+\.js$/.test(name),
);
log(`The glossary ${reporter ? 'reports its page views' : 'has no analytics'}`);
const saveList = (page: ListPage) =>
  save(
    `${page.path}index.html`,
    renderListPage(page, renderList(page.content), index, reporter && `assets/${reporter}`),
  );
for (const page of lists) await saveList(page);
for (const entry of entries.filter(({ lastVersion }) => lastVersion)) {
  const forward = forwardToItem(entry, data);
  if (forward) await save(`${slugPath(entry)}/index.html`, forward);
  else await saveList(goneTopic(entry));
}
for (const group of TOPIC_GROUPS) await save(`${group}/index.html`, forwardToList(group, SITE));
await save('sitemap.xml', sitemap(SITE, ['', ...lists, ...all]));

let written = 0;
const pictures = new Map(
  pages.flatMap(({ structure }) => (structure ? [[structure.controller, structure.picture]] : [])),
);
await Promise.all([
  captureApp(folder, pages, async (page, capture) => {
    const recipes = await drawnRecipes(data, page.content);
    const text = renderText(page.content, recipes, (id) => data.entries.get(id));
    await save(`${page.path}index.html`, renderPage(page, capture, text, index));
    if (++written % 250 === 0) log(`${written} pages`);
  }),
  takePictures(join(root, 'public'), [...pictures.keys()], PICTURE, (controller, bytes) =>
    save(pictures.get(controller)!, bytes),
  ).then(() => log(`${pictures.size} pictures`)),
]);
if (only.length) log('Done. Links to other topics have no page');
else {
  // Before the check, as it is what explains pages that take too much.
  const { gtnhVersion } = data;
  const sizes = await pageSizes(folder);
  log(`Report: ${await writeReport({ gtnhVersion, topics, leftOut, entries, sizes })}`);
  const result = await verifyPages(folder, SITE);
  log(`${result.pages} pages, ${result.megabytes} MB`);
}
