/** The pages that need no app: a list of each group, topics that are gone, and the sitemap. */
import type { TopicLink } from '../../src/lib/topics/topicContent';
import { groupLabel, type TopicGroup } from '../../src/lib/topics/topicGroups';
import type { TopicPage } from './pages';
import { slugPath, type SlugEntry } from './slugs';

export interface ListPage {
  path: string;
  title: string;
  /** Search engines leave out the pages of topics that are gone. */
  isGone?: boolean;
  content: {
    group: TopicGroup;
    heading: string;
    summary: string;
    links?: TopicLink[];
    letters?: Array<{ letter: string; topics: TopicLink[] }>;
  };
}

const collator = new Intl.Collator('en', { numeric: true });

export function groupList(
  group: TopicGroup,
  pages: ReadonlyArray<Pick<TopicPage, 'path' | 'topic'>>,
  gtnhVersion: string,
): ListPage {
  const topics = pages
    .filter(({ topic }) => topic.group === group)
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
    path: `${group}/`,
    title: `${label} in GTNH ${gtnhVersion}`,
    content: {
      group,
      heading: label,
      summary: `${topics.length.toLocaleString('en-US')} ${group} in GT New Horizons ${gtnhVersion}, with their recipes and uses.`,
      letters: [...letters].map(([letter, list]) => ({ letter, topics: list })),
    },
  };
}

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
