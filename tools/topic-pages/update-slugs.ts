/** Brings `slugs.tsv` up to date with the version that visitors get, and prints how many topics it has. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readPublishedDataset } from './dataset';
import { formatSlugs, parseSlugs, slugPath, updateSlugs } from './slugs';
import { TOPIC_GROUPS } from '../../src/lib/topics/topicGroups';
import { writeReport } from './report';
import { chooseTopics, linkRecipes } from './topics';

const file = fileURLToPath(new URL('slugs.tsv', import.meta.url));
const before = existsSync(file) ? parseSlugs(readFileSync(file, 'utf8')) : undefined;
const data = await readPublishedDataset('public');
const { topics, leftOut } = chooseTopics(data, linkRecipes(data), before?.entries);
const after = updateSlugs(topics, data.gtnhVersion, before);
writeFileSync(file, formatSlugs(after));

const known = new Set(before?.entries.map(slugPath));
const added = after.entries.filter((entry) => !known.has(slugPath(entry)));
const gone = after.entries.filter(({ lastVersion }) => lastVersion);
console.log(`GTNH ${data.gtnhVersion}: ${topics.length} topics`);
for (const group of TOPIC_GROUPS)
  console.log(`  ${group}: ${topics.filter((topic) => topic.group === group).length}`);
console.log(`${added.length} new, ${gone.length} gone`);
const { gtnhVersion } = data;
console.log(
  `What changed and why: ${await writeReport({ gtnhVersion, topics, leftOut, entries: after.entries })}`,
);
