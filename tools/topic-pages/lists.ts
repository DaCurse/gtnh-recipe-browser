/** The pages that need no app: the glossary with a list of each group, topics that are gone, and the sitemap. */
import type { TopicLink } from '../../src/lib/topics/topicContent';
import {
  GLOSSARY,
  groupLabel,
  listPath,
  TOPIC_GROUPS,
  type TopicGroup,
} from '../../src/lib/topics/topicGroups';
import type { TopicDataset } from './dataset';
import { itemAddress, type TopicPage } from './pages';
import { escape } from './render';
import { slugPath, type SlugEntry } from './slugs';

export interface ListPage {
  path: string;
  title: string;
  /** Search engines leave out the pages of topics that are gone. */
  isGone?: boolean;
  content: {
    /** Missing on the start of the glossary. */
    group?: TopicGroup;
    heading: string;
    summary: string;
    links?: Array<TopicLink & { note?: string }>;
    letters?: Array<{ letter: string; topics: TopicLink[] }>;
    /** Items in the app, on pages that send visitors there for the rest. */
    searchable?: number;
  };
}

type Listed = Pick<TopicPage, 'path' | 'topic'>;
type Version = Pick<TopicDataset, 'gtnhVersion' | 'searchable'>;

/** What the rules in `topics.ts` put into a group. */
const CONTENTS: Record<TopicGroup, string> = {
  materials: 'with parts such as ingots, dusts and plates',
  machines: 'and crafting methods, with what they make',
  multiblocks: 'with their blocks and size',
  chemicals: 'and other fluids',
  components: 'used in many recipes, quests or multiblocks',
};

const collator = new Intl.Collator('en', { numeric: true });
const count = (value: number) => value.toLocaleString('en-US');
const inGroup = (pages: readonly Listed[], group: TopicGroup) =>
  pages.filter(({ topic }) => topic.group === group);
const describe = (pages: readonly Listed[], group: TopicGroup, kind = '') =>
  `${count(inGroup(pages, group).length)} ${kind}${group} ${CONTENTS[group]}`;

export function groupList(
  group: TopicGroup,
  pages: readonly Listed[],
  { gtnhVersion, searchable }: Version,
): ListPage {
  const topics = inGroup(pages, group)
    .map(({ path, topic }) => ({ name: topic.name, href: path }))
    .sort((left, right) => collator.compare(left.name, right.name));
  const letters = new Map<string, TopicLink[]>();
  for (const topic of topics) {
    const first = topic.name.normalize('NFKD').replace(/^[^\p{L}\p{N}]+/u, '')[0]!;
    const letter = /\p{L}/u.test(first) ? first.toUpperCase() : '0-9';
    letters.set(letter, [...(letters.get(letter) ?? []), topic]);
  }
  const label = groupLabel(group);
  return {
    path: listPath(group),
    title: `${label} in GTNH ${gtnhVersion}`,
    content: {
      group,
      heading: label,
      // Every multiblock has a page.
      summary: `${describe(pages, group, group === 'multiblocks' ? '' : 'highlighted ')} in GT New Horizons ${gtnhVersion}.`,
      letters: [...letters].map(([letter, list]) => ({ letter, topics: list })),
      searchable,
    },
  };
}

/** The start of the glossary, with a line for each group. */
export const glossary = (
  pages: readonly Listed[],
  { gtnhVersion, searchable }: Version,
): ListPage => ({
  path: GLOSSARY,
  title: `Glossary of GTNH ${gtnhVersion}`,
  content: {
    heading: 'Glossary',
    summary: `Highlights from GT New Horizons ${gtnhVersion}: materials, machines, multiblocks, chemicals and components.`,
    links: TOPIC_GROUPS.map((group) => ({
      name: groupLabel(group),
      href: listPath(group),
      note: describe(pages, group),
    })),
    searchable,
  },
});

/** Nobody reads a page that forwards, so the next one doesn't count it as where they came from. */
const UNSEEN = '<meta name="referrer" content="origin" />';

/** Sends visitors who shorten the address of a topic to the list of its group. */
export const forwardToList = (group: TopicGroup, site: string) =>
  `<!doctype html>
<html lang="en">
<meta charset="UTF-8" />
${UNSEEN}
<title>${groupLabel(group)}</title>
<link rel="canonical" href="${site}${listPath(group)}" />
<meta http-equiv="refresh" content="0; url=../${listPath(group)}" />
<a href="../${listPath(group)}">${groupLabel(group)}</a>
</html>
`;

/** Sends visitors of a topic that is gone to its item, if the game still has it. */
export function forwardToItem(
  { name, identity }: SlugEntry,
  { names }: Pick<TopicDataset, 'names'>,
): string | undefined {
  const item = identity.find((id) => names.has(id));
  if (item === undefined) return undefined;
  const address = `../../${itemAddress(item).replace('./', '')}`;
  return `<!doctype html>
<html lang="en">
<meta charset="UTF-8" />
${UNSEEN}
<title>${escape(name)}</title>
<meta name="robots" content="noindex" />
<meta http-equiv="refresh" content="0; url=${address}" />
<a href="${address}">${escape(name)}</a>
</html>
`;
}

/** The page of a topic that the game no longer has. */
export function goneTopic(entry: SlugEntry): ListPage {
  const { group, name, lastVersion } = entry;
  return {
    path: `${slugPath(entry)}/`,
    title: `${name} (${group}, GTNH ${lastVersion})`,
    isGone: true,
    content: {
      group,
      heading: name,
      summary: `GT New Horizons ${lastVersion} was the last version with a page for ${name}.`,
      links: [
        {
          name: 'Search for it in the app',
          href: `./?page=items&search=${encodeURIComponent(name)}`,
        },
      ],
    },
  };
}

export const sitemap = (site: string, pages: ReadonlyArray<string | { path: string }>) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages
  .map((page) => `<url><loc>${site}${typeof page === 'string' ? page : page.path}</loc></url>`)
  .join('\n')}
</urlset>
`;
