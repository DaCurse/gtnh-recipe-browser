/** The folders that topic pages lie in, such as `materials/steel/`. */
export const TOPIC_GROUPS = [
  'materials',
  'machines',
  'multiblocks',
  'chemicals',
  'components',
] as const;
export type TopicGroup = (typeof TOPIC_GROUPS)[number];

export const groupLabel = (group: TopicGroup) => group[0]!.toUpperCase() + group.slice(1);

/** The lists of all topics, by group. */
export const GLOSSARY = 'glossary/';
export const listPath = (group: TopicGroup) => `${GLOSSARY}${group}/`;

const IN_PATH = new RegExp(`/(${TOPIC_GROUPS.join('|')})/.*$`);

/** The group of a page of its own, from its path. */
export const groupOfPath = (path: string) => IN_PATH.exec(path)?.[1] as TopicGroup | undefined;

/** The path without the group and the topic. */
export const pathWithoutTopic = (path: string) => path.replace(IN_PATH, '/');
