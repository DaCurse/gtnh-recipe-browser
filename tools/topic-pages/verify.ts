/** Checks the finished pages in the folder of the site. */
import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { GLOSSARY, TOPIC_GROUPS } from '../../src/lib/topics/topicGroups';

/** GitHub Pages allows 1 GB for the whole site. */
export const MOST_BYTES = 200 * 1024 * 1024;
const READ_AT_ONCE = 32;

const decode = (text: string) =>
  text.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code))).replace(/&amp;/g, '&');

export interface CheckedPage {
  path: string;
  html: string;
}

/** What is wrong with a page by itself or next to the others. `exists` looks for a file of the site. */
export function pageProblems(
  pages: Iterable<CheckedPage>,
  site: string,
  exists: (file: string) => boolean,
): string[] {
  const problems: string[] = [];
  const titles = new Map<string, string>();
  const known = new Map<string, boolean>();
  const isThere = (address: string) => {
    const file = address === '' || address.endsWith('/') ? `${address}index.html` : address;
    let found = known.get(file);
    if (found === undefined) known.set(file, (found = exists(file)));
    return found;
  };
  for (const { path, html } of pages) {
    const forwards = html.includes('http-equiv="refresh"');
    const title = /<title>(.*?)<\/title>/.exec(html)?.[1] ?? '';
    if (!forwards && (!title || titles.has(title)))
      problems.push(`${path} has the title of ${titles.get(title) ?? 'nothing'}`);
    if (!forwards) titles.set(title, path);
    if (!forwards && !html.includes(`<link rel="canonical" href="${site}${path}"`))
      problems.push(`${path} names another address as its own`);
    const isTopic = path.split('/').length > 2 && !path.startsWith(GLOSSARY);
    if (isTopic && !/noindex/.test(html) && !/class="topic-text"/.test(html))
      problems.push(`${path} has no text`);
    if (/ style="[^"]*function\b/.test(html)) problems.push(`${path} has code in a style`);
    for (const [, written] of html.matchAll(/(?:href|src)="([^"]*)"|url\((?!#)[^)]*\)/g)) {
      if (written === undefined || /^(?:https?:|data:|#)/.test(written)) continue;
      const address = decode(written)
        .replace(/^(?:\.\/|(?:\.\.\/)+)/, '')
        .replace(/[?#].*$/s, '');
      if (!isThere(address)) problems.push(`${path} links to ${written}, which is not there`);
    }
    for (const [, sheet] of html.matchAll(/url\(\.\/([^)]*)\)/g))
      if (!isThere(sheet!)) problems.push(`${path} shows ${sheet}, which is not there`);
  }
  return problems;
}

/** The files of all pages with their sizes. */
async function pageFiles(folder: string): Promise<Map<string, number>> {
  const files = new Map<string, number>();
  for (const group of [GLOSSARY.slice(0, -1), ...TOPIC_GROUPS])
    for (const file of await readdir(join(folder, group), { recursive: true })) {
      const entry = await stat(join(folder, group, file));
      if (entry.isFile()) files.set(`${group}/${file.replaceAll('\\', '/')}`, entry.size);
    }
  return files;
}

/** Bytes by the path of a page, with its picture. */
export async function pageSizes(folder: string): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  for (const [file, bytes] of await pageFiles(folder)) {
    const path = file.slice(0, file.lastIndexOf('/') + 1);
    sizes.set(path, (sizes.get(path) ?? 0) + bytes);
  }
  return sizes;
}

/** Reads every page of the groups. Fails with everything that is wrong. */
export async function verifyPages(folder: string, site: string) {
  const found = await pageFiles(folder);
  const files = [...found.keys()];
  const bytes = [...found.values()].reduce((sum, size) => sum + size, 0);
  const pages: CheckedPage[] = [];
  const documents = files.filter((file) => file.endsWith('/index.html'));
  for (let first = 0; first < documents.length; first += READ_AT_ONCE)
    pages.push(
      ...(await Promise.all(
        documents.slice(first, first + READ_AT_ONCE).map(async (file) => ({
          path: file.slice(0, -'index.html'.length),
          html: await readFile(join(folder, file), 'utf8'),
        })),
      )),
    );
  const exists = (file: string) => existsSync(join(folder, file));
  const problems = pageProblems(pages, site, exists);
  const sitemap = await readFile(join(folder, 'sitemap.xml'), 'utf8');
  const listed = new Set(
    [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(([, url]) => url!.slice(site.length)),
  );
  for (const path of listed)
    if (!exists(`${path}index.html`))
      problems.push(`The sitemap lists ${path}, which is not there`);
  for (const { path, html } of pages)
    if (listed.has(path) === /noindex|http-equiv="refresh"/.test(html))
      problems.push(`The sitemap is wrong about ${path}`);
  // Every visitor of the app would download what the service worker lists.
  const worker = await readFile(join(folder, 'sw.js'), 'utf8');
  if (
    [GLOSSARY, ...TOPIC_GROUPS.map((group) => `${group}/`)].some((path) =>
      worker.includes(`"${path}`),
    )
  )
    problems.push('The service worker downloads topic pages');
  const megabytes = Math.round(bytes / 1024 / 1024);
  if (bytes > MOST_BYTES)
    problems.push(`The pages take ${megabytes} MB, more than ${MOST_BYTES / 1024 / 1024}`);
  if (problems.length)
    throw new Error(
      `${problems.length} problems with the topic pages:\n${problems.slice(0, 40).join('\n')}`,
    );
  return { pages: pages.length, megabytes };
}
