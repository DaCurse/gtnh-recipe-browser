/**
 * Keeps the addresses of topics. `slugs.tsv` has a line per topic: its path, its
 * name, the last version that had it if it is gone, and the IDs that identify it.
 */
import { byPublishedOrder } from '../../src/lib/dataset/store/recordOrder';
import { TOPIC_GROUPS, type TopicGroup } from '../../src/lib/topics/topicGroups';
import type { Topic } from './topics';

/** More topics than this mean that a rule lets too much through. */
export const MOST_TOPICS = 4000;

export interface SlugEntry {
  group: TopicGroup;
  slug: string;
  name: string;
  /** The last version with the topic, once it is gone. */
  lastVersion?: string;
  identity: string[];
}

export interface SlugFile {
  gtnhVersion: string;
  entries: SlugEntry[];
}

type NamedTopic = Pick<Topic, 'group' | 'name' | 'identity'>;

export const slugPath = ({ group, slug }: Pick<SlugEntry, 'group' | 'slug'>) => `${group}/${slug}`;

/** `Coke Oven (Railcraft)` becomes `coke-oven-railcraft`. */
export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f']/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  if (!slug) throw new Error(`"${name}" has no letters for an address`);
  return slug;
}

export function parseSlugs(text: string): SlugFile {
  const [header, ...lines] = text.trimEnd().split('\n');
  const gtnhVersion = /^# GTNH (\S+)$/.exec(header!)?.[1];
  if (!gtnhVersion) throw new Error('The slug file has no version');
  return {
    gtnhVersion,
    entries: lines.map((line) => {
      const [path, name, lastVersion, ...identity] = line.split('\t');
      const [group, slug] = path!.split('/');
      return {
        group: group as TopicGroup,
        slug: slug!,
        name: name!,
        ...(lastVersion && { lastVersion }),
        identity,
      };
    }),
  };
}

export function formatSlugs({ gtnhVersion, entries }: SlugFile): string {
  const lines = [...entries]
    .sort(
      (left, right) =>
        TOPIC_GROUPS.indexOf(left.group) - TOPIC_GROUPS.indexOf(right.group) ||
        byPublishedOrder(left.slug, right.slug),
    )
    .map((entry) =>
      [slugPath(entry), entry.name, entry.lastVersion ?? '', ...entry.identity].join('\t'),
    );
  return [`# GTNH ${gtnhVersion}`, ...lines, ''].join('\n');
}

/** The entry of a topic is the one that shares the most IDs with it, or else has its address. */
export function matchSlugs<T extends NamedTopic>(
  topics: readonly T[],
  entries: readonly SlugEntry[],
): Map<T, SlugEntry> {
  const owners = new Map<string, SlugEntry>();
  const byPath = new Map<string, SlugEntry>();
  for (const entry of entries) {
    byPath.set(slugPath(entry), entry);
    for (const id of entry.identity) owners.set(`${entry.group}/${id}`, entry);
  }
  const candidates = topics.flatMap((topic) => {
    const shared = new Map<SlugEntry, number>();
    for (const id of topic.identity) {
      const entry = owners.get(`${topic.group}/${id}`);
      if (entry) shared.set(entry, (shared.get(entry) ?? 0) + 1);
    }
    const same = byPath.get(slugPath({ group: topic.group, slug: slugify(topic.name) }));
    if (same && !shared.has(same)) shared.set(same, 0);
    return [...shared].map(([entry, count]) => ({ topic, entry, count }));
  });
  candidates.sort((left, right) => right.count - left.count);
  const matches = new Map<T, SlugEntry>();
  const taken = new Set<SlugEntry>();
  for (const { topic, entry } of candidates) {
    if (matches.has(topic) || taken.has(entry)) continue;
    matches.set(topic, entry);
    taken.add(entry);
  }
  return matches;
}

/** Topics keep the address they have, also under a new name. Topics that are gone stay listed. */
export function updateSlugs(
  topics: readonly NamedTopic[],
  gtnhVersion: string,
  before: SlugFile = { gtnhVersion, entries: [] },
): SlugFile {
  if (topics.length > MOST_TOPICS)
    throw new Error(`${topics.length} topics are more than ${MOST_TOPICS}. Tighten the rules.`);
  const matches = matchSlugs(topics, before.entries);
  const kept = new Set(matches.values());
  const entries = topics.map(({ group, name, identity }, index): SlugEntry => {
    const slug = matches.get(topics[index]!)?.slug ?? slugify(name);
    return { group, slug, name, identity };
  });
  for (const entry of before.entries)
    if (!kept.has(entry))
      entries.push({ ...entry, lastVersion: entry.lastVersion ?? before.gtnhVersion });
  const names = new Map<string, string>();
  for (const entry of entries) {
    const path = slugPath(entry);
    const other = names.get(path);
    if (other !== undefined)
      throw new Error(`"${other}" and "${entry.name}" have the same address, ${path}`);
    names.set(path, entry.name);
  }
  return { gtnhVersion, entries };
}
