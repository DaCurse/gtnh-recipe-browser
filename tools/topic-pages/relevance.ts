/**
 * How much a topic matters in the game, from what needs it. Signals that are too weak alone add up:
 * 1 is enough for a page. `topics.ts` says which topics need that much.
 */
import type { TopicDataset, TopicQuest } from './dataset';
import { isShape, materialForm } from './forms';
import type { RecipeLinks } from './topics';

/** What earns a page by itself. Half of it is half a reason, and other signals can add the rest. */
const PRODUCTS = 15;
const QUESTS = 3;
const MULTIBLOCKS = 2;
/** Any item of a dictionary this large will do, so none of them is important by itself. */
const INTERCHANGEABLE = 50;

export interface Relevance {
  /** The sum of its parts. */
  score: number;
  /** Recipes that use it for something else. */
  recipes: number;
  /** Kinds of things those recipes make. */
  kinds: number;
  /** The kinds, with a little more for those that many recipes make. */
  products: number;
  /** Quests that ask for any of its items. */
  quests: number;
  /** Those that are main quests about it. They count twice. */
  mainQuests: number;
  /** Recipes that a machine runs. */
  runs?: number;
  /** Multiblocks that are built with it. An old model and its replacement are one. */
  multiblocks: number;
}

const modOf = (id: string) => id.split(':')[1]!;

/**
 * Things that are mostly made into each other: the building blocks of Ztones, and the drinks and
 * brews of GregTech. A recipe for one of them isn't a use.
 */
export const isPastime = (id: string) =>
  modOf(id) === 'Ztones' || id.startsWith('f:gregtech:potion.');

interface Sources {
  data: TopicDataset;
  links: RecipeLinks;
  /** What items of one kind have in common: tiers and colors have one name. */
  commonName(name: string): string;
  /** The multiblocks that need an item, by the name of their page. */
  structuresWith: ReadonlyMap<string, ReadonlySet<string>>;
  crafters: ReadonlySet<string>;
}

/** Returns a function that rates the items of a topic together. */
export function relevanceOf({ data, links, commonName, structuresWith, crafters }: Sources) {
  const { names, details, groups, recipes } = data;
  const quests = new Map<string, Set<TopicQuest>>();
  for (const quest of data.quests)
    for (const id of quest.asks) quests.set(id, (quests.get(id) ?? new Set()).add(quest));

  /** Recipes that name an item. `links` also has those that take any of a few similar items. */
  const naming = new Map<string, Set<number>>();
  for (const index of new Set([...links.uses.values()].flatMap((uses) => [...uses])))
    for (const { goodsId, kind } of recipes[index]!.inputs) {
      if (kind !== 'item' && kind !== 'fluid') continue;
      naming.set(goodsId, (naming.get(goodsId) ?? new Set()).add(index));
    }

  /** Plates of all materials are one kind of thing, and so are all signs. */
  const kinds = new Map<string, string>();
  function kindOf(id: string): string {
    let kind = kinds.get(id);
    if (kind !== undefined) return kind;
    const found = (details.get(id)?.oreDictionaryIds ?? []).flatMap(
      (dictionary) => materialForm(dictionary) ?? [],
    )[0];
    const name = names.get(id) ?? id;
    if (found) kind = isShape(found.form) ? `${found.form} form` : `${found.material} material`;
    else if (id.startsWith('f:')) kind = name;
    else
      kind = commonName(name.normalize('NFKC'))
        .replace(/(.)\s*\([^)]*\)$/, '$1')
        .split(' ')
        .at(-1)!
        .toLowerCase();
    kinds.set(id, kind);
    return kind;
  }

  /** Something needs it: a quest, a multiblock, or a recipe for another kind of thing. */
  const needed = new Map<string, boolean>();
  function isNeeded(id: string): boolean {
    let is = needed.get(id);
    if (is === undefined) {
      is =
        quests.has(id) ||
        structuresWith.has(id) ||
        crafters.has(id) ||
        [...(links.uses.get(id) ?? [])].some((index) => {
          const product = recipes[index]!.outputs[0]?.goodsId;
          return product !== undefined && kindOf(product) !== kindOf(id);
        });
      needed.set(id, is);
    }
    return is;
  }

  const isInterchangeable = (id: string) =>
    details
      .get(id)
      ?.oreDictionaryIds.some((group) => groups.get(group)!.itemIds.length > INTERCHANGEABLE);

  return (items: readonly string[]): Relevance => {
    const own = new Set(items);
    const special = items.filter((id) => !isInterchangeable(id));
    // Tools and old circuits that nothing makes only stand in for others.
    const uses = items.some((id) => links.makes.has(id)) ? links.uses : naming;
    /** Recipes by the kind of thing that they make. */
    const made = new Map<string, number>();
    /** Kinds of things that nothing needs, by mod. */
    const endings = new Map<string, Set<string>>();
    let using = 0;
    for (const index of new Set(special.flatMap((id) => [...(uses.get(id) ?? [])]))) {
      const { outputs } = recipes[index]!;
      if (outputs.some(({ goodsId }) => own.has(goodsId))) continue;
      const product = outputs[0]?.goodsId;
      if (product && isPastime(product)) continue;
      using++;
      // Burning it for power makes nothing.
      if (!product) made.set('power', (made.get('power') ?? 0) + 1);
      else if (isNeeded(product)) made.set(kindOf(product), (made.get(kindOf(product)) ?? 0) + 1);
      // Signs, slabs and armor lead nowhere. Those of a mod count together, like one kind.
      else {
        const mod = modOf(product);
        endings.set(mod, (endings.get(mod) ?? new Set()).add(kindOf(product)));
      }
    }
    // The second recipe for a kind adds less than the first, and the hundredth almost nothing.
    const products = [...made.values(), ...[...endings.values()].map(({ size }) => size)].reduce(
      (sum, count) => sum + Math.log2(1 + count),
      0,
    );
    const asking = new Set(items.flatMap((id) => [...(quests.get(id) ?? [])]));
    const mainQuests = [...asking].filter(({ about }) => about && own.has(about)).length;
    const built = new Set(special.flatMap((id) => [...(structuresWith.get(id) ?? [])])).size;
    return {
      score: products / PRODUCTS + (asking.size + mainQuests) / QUESTS + built / MULTIBLOCKS,
      recipes: using,
      kinds: made.size + [...endings.values()].reduce((sum, { size }) => sum + size, 0),
      products,
      quests: asking.size,
      mainQuests,
      multiblocks: built,
    };
  };
}
