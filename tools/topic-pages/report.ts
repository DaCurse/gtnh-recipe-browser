/**
 * Explains the choice of topics to developers: what is in and out by how much, and what the pages
 * take of the budget. It isn't part of the site.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOPIC_GROUPS } from '../../src/lib/topics/topicGroups';
import type { Relevance } from './relevance';
import { MOST_TOPICS, parseSlugs, slugPath, type SlugEntry } from './slugs';
import { ENOUGH, KEEP, type LeftOut, type Reason, type Topic } from './topics';
import { MOST_BYTES } from './verify';

const root = fileURLToPath(new URL('../../', import.meta.url));
const FOLDER = join(root, '.export-work/topic-report');
const WEAKEST = 15;
const STRONGEST = 40;
const LARGEST = 25;

const REASONS: Record<Reason, string> = {
  rule: 'the rule of its group',
  relevant: 'relevant enough',
  kept: 'had a page before',
  added: 'added by hand',
};

export interface Choice {
  gtnhVersion: string;
  topics: ReadonlyArray<Pick<Topic, 'group' | 'name' | 'identity' | 'relevance' | 'reason'>>;
  leftOut: readonly LeftOut[];
  /** The addresses of the topics now, and those to compare with. */
  entries: readonly SlugEntry[];
  before: readonly SlugEntry[];
  /** Bytes by the path of a page, with its picture. Missing before the pages are built. */
  sizes?: ReadonlyMap<string, number>;
}

type Rated = Choice['topics'][number] | LeftOut;

const weakestFirst = (left: Rated, right: Rated) => left.relevance.score - right.relevance.score;
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const kilobytes = (bytes: number) => `${Math.round(bytes / 1024)} KB`;
const percent = (part: number, whole: number) => `${Math.round((part / whole) * 100)}%`;
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

function signals({ runs, recipes, kinds, quests, mainQuests, multiblocks }: Relevance): string {
  const count = (value: number, one: string) =>
    value ? [`${value} ${one}${value > 1 ? 's' : ''}`] : [];
  const found = [
    ...(runs ? count(runs, 'recipe').map((text) => `runs ${text}`) : []),
    ...(recipes ? [`${count(kinds, 'kind')[0]} of product in ${count(recipes, 'recipe')[0]}`] : []),
    ...count(quests, 'quest').map((text) => text + (mainQuests ? ` (${mainQuests} main)` : '')),
    ...count(multiblocks, 'multiblock'),
  ];
  return found.join(', ') || 'nothing known needs it';
}

function table(head: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | number>>) {
  if (!rows.length) return 'None.';
  const line = (cells: ReadonlyArray<string | number>) =>
    `| ${cells.map((cell) => String(cell).replaceAll('|', '\\|')).join(' | ')} |`;
  return [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n');
}

const RATED = ['Topic', 'Relevance', 'Signals'];
const rated = (topic: Rated) => [
  `${topic.group}/${topic.name}`,
  topic.relevance.score.toFixed(2),
  signals(topic.relevance),
];

export function curationReport(choice: Choice): string {
  const { gtnhVersion, topics, leftOut, entries, before, sizes } = choice;
  const isLive = ({ lastVersion }: SlugEntry) => !lastVersion;
  const byId = new Map(
    [...leftOut, ...topics].flatMap((topic) =>
      topic.identity.map((id) => [`${topic.group}/${id}`, topic] as const),
    ),
  );
  const find = ({ group, identity }: SlugEntry) =>
    identity.flatMap((id) => byId.get(`${group}/${id}`) ?? [])[0];
  const missingFrom = (those: readonly SlugEntry[], others: readonly SlugEntry[]) => {
    const paths = new Set(others.filter(isLive).map(slugPath));
    return those.filter((entry) => isLive(entry) && !paths.has(slugPath(entry)));
  };
  const changes = (changed: readonly SlugEntry[]) =>
    table(
      RATED,
      changed
        .map((entry) => ({ entry, topic: find(entry) }))
        .sort(
          (left, right) => (left.topic?.relevance.score ?? 0) - (right.topic?.relevance.score ?? 0),
        )
        .map(({ entry, topic }) =>
          topic
            ? [slugPath(entry), ...rated(topic).slice(1)]
            : [slugPath(entry), '', 'not in the game, or nothing makes it'],
        ),
    );
  const added = missingFrom(entries, before);
  const removed = missingFrom(before, entries);
  const total = sizes && sum([...sizes.values()]);
  const inGroup = <T extends Rated>(all: readonly T[], group: string) =>
    all.filter((topic) => topic.group === group);
  const sizesOf = (group: string) =>
    [...(sizes ?? [])].flatMap(([path, bytes]) => (path.startsWith(`${group}/`) ? [bytes] : []));

  return `# Topics of GTNH ${gtnhVersion}

A topic is relevant enough for a page with ${ENOUGH.toFixed(2)}, and keeps the page it has with ${KEEP.toFixed(2)}.
\`relevance.ts\` says how signals add up. \`topics.tsv\` next to this file has every candidate.

## Budget

${table(
  ['', 'Used', 'Limit', 'Share'],
  [
    ['Topics', topics.length, MOST_TOPICS, percent(topics.length, MOST_TOPICS)],
    ...(total
      ? [['Size', megabytes(total), megabytes(MOST_BYTES), percent(total, MOST_BYTES)]]
      : []),
  ],
)}

${total ? `There is room for about ${Math.max(0, Math.floor((MOST_BYTES - total) / (total / topics.length)))} more pages of average size.` : 'Sizes are known after `npm run topics:build`.'}

## Groups

${table(
  ['Group', 'Topics', ...Object.values(REASONS), 'Median relevance', 'Size', 'Average'],
  TOPIC_GROUPS.map((group) => {
    const own = inGroup(topics, group).sort(weakestFirst);
    const bytes = sum(sizesOf(group));
    return [
      group,
      own.length,
      ...Object.keys(REASONS).map(
        (reason) => own.filter((topic) => topic.reason === reason).length,
      ),
      (own[Math.floor(own.length / 2)]?.relevance.score ?? 0).toFixed(2),
      ...(sizes ? [megabytes(bytes), kilobytes(bytes / Math.max(1, own.length))] : ['', '']),
    ];
  }),
)}

## New (${added.length})

${changes(added)}

## Gone (${removed.length})

${changes(removed)}

## Weakest with a page

${TOPIC_GROUPS.map(
  (group) =>
    `### ${group}\n\n${table(
      [...RATED, 'Has a page because'],
      inGroup(topics, group)
        .sort(weakestFirst)
        .slice(0, WEAKEST)
        .map((topic) => [...rated(topic), REASONS[topic.reason]]),
    )}`,
).join('\n\n')}

## Strongest without a page

${TOPIC_GROUPS.filter((group) => inGroup(leftOut, group).length)
  .map(
    (group) =>
      `### ${group}\n\n${table(
        RATED,
        inGroup(leftOut, group)
          .sort((left, right) => weakestFirst(right, left))
          .slice(0, STRONGEST)
          .map(rated),
      )}`,
  )
  .join('\n\n')}
${
  sizes
    ? `
## Largest pages

${table(
  ['Page', 'Size'],
  [...sizes]
    .sort(([, left], [, right]) => right - left)
    .slice(0, LARGEST)
    .map(([path, bytes]) => [path, kilobytes(bytes)]),
)}
`
    : ''
}`;
}

/** Every topic and candidate, for a spreadsheet or a diff. */
export const curationTable = ({ topics, leftOut }: Pick<Choice, 'topics' | 'leftOut'>) =>
  [
    'group\tname\tpage\trelevance\tproducts\tkinds\trecipes\tquests\tmain quests\tmultiblocks\truns',
    ...[
      ...topics.map((topic) => ({ ...topic, page: REASONS[topic.reason] })),
      ...leftOut.map((topic) => ({ ...topic, page: '' })),
    ]
      .sort(
        (left, right) =>
          TOPIC_GROUPS.indexOf(left.group) - TOPIC_GROUPS.indexOf(right.group) ||
          weakestFirst(right, left),
      )
      .map(({ group, name, page, relevance }) =>
        [
          group,
          name,
          page,
          relevance.score.toFixed(3),
          relevance.products.toFixed(2),
          relevance.kinds,
          relevance.recipes,
          relevance.quests,
          relevance.mainQuests,
          relevance.multiblocks,
          relevance.runs ?? '',
        ].join('\t'),
      ),
    '',
  ].join('\n');

/** The addresses to compare with, from a commit: the push before this one in CI, or the last one. */
function earlierSlugs(): SlugEntry[] | undefined {
  for (const commit of [process.env.TOPICS_BEFORE, 'HEAD']) {
    if (!commit) continue;
    try {
      const file = `${commit}:tools/topic-pages/slugs.tsv`;
      const options = { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 } as const;
      return parseSlugs(execFileSync('git', ['show', file], { ...options, stdio: 'pipe' })).entries;
    } catch {
      console.warn(`${commit} has no addresses to compare with`);
    }
  }
  return undefined;
}

/** Writes the report outside of the site. Returns where it is. */
export async function writeReport(choice: Omit<Choice, 'before'>): Promise<string> {
  await mkdir(FOLDER, { recursive: true });
  const file = join(FOLDER, 'report.md');
  await writeFile(file, curationReport({ ...choice, before: earlierSlugs() ?? choice.entries }));
  await writeFile(join(FOLDER, 'topics.tsv'), curationTable(choice));
  return file;
}
