import type { ChainRelevance } from './chainRelevance';
import type { ChainRecipe } from './recipeChain';

/** What it costs a route to take the intermediate beside what it carries, not to be made of it. */
const BESIDE = 4;

/** Something that a route has to go through. */
export interface Passage {
  /** Its forms, by item. */
  forms: Uint8Array;
  /**
   * What a step costs on top for going through it: nothing if it carries it on, a little if it only
   * takes it too, such as an acid, and Infinity if it does neither.
   */
  toll(recipe: number, carried: number): number;
  /** Whether a route goes through it, given what it starts with. */
  passes(steps: readonly number[], seeds: ReadonlySet<number>): boolean;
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
): Passage {
  const { family, links } = relevance;
  const { members } = links;
  const forms = new Uint8Array(family.length);
  const items = members(through);
  const exact = ends.some((end) => items.some((item) => family[item] === family[end]));
  const materials = new Set(items.map((item) => family[item]!));
  if (!exact)
    family.forEach((material, item) => {
      if (materials.has(material)) forms[item] = 1;
    });
  const own = new Set(items.flatMap((item) => relevance.carriers(relevance.bare(item))));
  for (const item of own) forms[item] = 1;
  const taken = Uint8Array.from(recipes, ([, , slots]) =>
    slots.some((slot) => members(slot).every((item) => own.has(item))) ? 1 : 0,
  );
  return {
    forms,
    toll: (recipe, carried) => (forms[carried] ? 0 : taken[recipe] ? BESIDE : Infinity),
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
  };
}
