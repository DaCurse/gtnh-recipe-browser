import type { ChainRelevance } from './chainRelevance';
import type { ChainRecipe } from './recipeChain';

/** What it costs a route to take the intermediate beside what it carries, not to be made of it. */
const BESIDE = 4;

/** Something that a route has to go through. */
export interface Passage {
  /** Its forms, by item. */
  forms: Uint8Array;
  /** Its material, and that of what it is a cell of. */
  materials: ReadonlySet<number>;
  /**
   * What a step costs on top for going through it: nothing if it carries it on, a little if it only
   * takes it too, such as an acid, and Infinity if it does neither.
   */
  toll(recipe: number, carried: number): number;
  /** Whether a route goes through it, given what it starts with. */
  passes(steps: readonly number[], seeds: ReadonlySet<number>): boolean;
  /** The first step that takes it beside what it carries, and which form, if the way never carries it. */
  beside(way: {
    steps: readonly number[];
    nodes: readonly number[];
  }): { step: number; item: number } | undefined;
}

/**
 * Any form of the material will do, as it makes no difference whether a route has the dust or the
 * molten form of it. Between two forms of one material, such as from a dust to an ingot, it does.
 * It also does for what is only taken beside: a machine casing is of steel, but takes no ingot.
 */
export function passageOf(
  relevance: ChainRelevance,
  recipes: readonly ChainRecipe[],
  through: number,
  ends: readonly number[],
  beside = BESIDE,
): Passage {
  const { family, links } = relevance;
  const { members } = links;
  const forms = new Uint8Array(family.length);
  // Breaking an ore gives the raw form of it, which no recipe says.
  const items = members(through).flatMap((item) => [item, ...relevance.dugFrom(item)]);
  const exact = ends.some((end) => items.some((item) => family[item] === family[end]));
  const materials = new Set(items.map((item) => family[item]!));
  if (!exact)
    family.forEach((material, item) => {
      if (materials.has(material)) forms[item] = 1;
    });
  const own = new Set(items.flatMap((item) => relevance.carriers(relevance.bare(item))));
  for (const item of own) forms[item] = 1;
  const takes = (slot: number) => members(slot).every((item) => own.has(item));
  const taken = Uint8Array.from(recipes, ([, , slots]) => (slots.some(takes) ? 1 : 0));
  return {
    forms,
    materials,
    toll: (recipe, carried) => (forms[carried] ? 0 : taken[recipe] ? beside : Infinity),
    passes(steps, seeds) {
      const known = new Set(seeds);
      return steps.some((recipe) => {
        const [, , slots, made] = recipes[recipe]!;
        if (taken[recipe]) return true;
        if (slots.some((slot) => members(slot).some((item) => forms[item] && known.has(item))))
          return true;
        for (const item of made.flatMap(members)) known.add(item);
        return false;
      });
    },
    beside({ steps, nodes }) {
      if (nodes.some((node) => forms[node])) return undefined;
      const step = steps.findIndex((recipe) => taken[recipe]);
      if (step < 0) return undefined;
      const given = members(recipes[steps[step]!]![2].find(takes)!);
      return { step, item: given.includes(through) ? through : given[0]! };
    },
  };
}
