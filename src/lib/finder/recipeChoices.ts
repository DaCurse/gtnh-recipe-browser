/**
 * Sorts the recipes of one machine by what tells them apart, so that a player chooses between
 * ingredients or products instead of paging through cards that look the same.
 */
import { isRecycling } from '../recipes/recycling';
import type { Ingredient, Recipe } from '../types';
import type { RecipeConstraints } from './recipeFinder';

/** A recipe that does another one several times at once. */
interface Batch {
  recipe: Recipe;
  times: number;
}

export interface RecipeChoice {
  /** What names it: an ingredient, or a product if the person asked what something is used for. */
  names: Ingredient[];
  /** Recipes with the same result that swap one ingredient. */
  recipes: Recipe[];
  /** What tells each of the recipes from the others. */
  swaps: Ingredient[][];
  /** Each of the recipes and the same in larger batches, the smallest first. */
  batches: Batch[][];
}

export interface MachineChoices {
  machine: string;
  choices: RecipeChoice[];
}

/** What goes with this many times as many results as another ingredient only helps it along. */
const HELPS = 3;

const identity = ({ ingredientGroupId, id }: Ingredient) => ingredientGroupId ?? id;
const uniqueBy = (ingredients: readonly Ingredient[]) => [
  ...new Map(ingredients.map((ingredient) => [identity(ingredient), ingredient])).values(),
];
/** What a recipe uses up. Molds, circuits and tools stay. */
const consumed = ({ inputs }: Recipe) => inputs.filter(({ amount }) => amount !== 0);
const keyOf = (ingredients: readonly Ingredient[]) => ingredients.map(identity).sort().join('\n');
const accepts = (ingredient: Ingredient, ids: readonly string[]) =>
  ids.some(
    (id) =>
      id === ingredient.id ||
      id === ingredient.ingredientGroupId ||
      ingredient.alternatives?.includes(id),
  );
const isFluid = ({ kind, id }: Ingredient) => kind === 'fluid' || id.startsWith('f:');

/** What all of these recipes use up. */
const sharedBy = (group: ReadonlyArray<{ taken: Ingredient[] }>) => {
  const [first, ...others] = group.map(({ taken }) => taken);
  const sides = others.map((taken) => new Set(taken.map(identity)));
  return first!.filter((ingredient) => sides.every((side) => side.has(identity(ingredient))));
};

/** How often a recipe does the same as another one with the same ingredients, if that comes out even. */
function timesOf(recipe: Recipe, other: Recipe): number | undefined {
  const amounts = (own: Recipe) => {
    const sums = new Map<string, number>();
    for (const [side, ingredients] of [consumed(own), own.outputs].entries())
      for (const ingredient of ingredients) {
        const key = `${side} ${identity(ingredient)} ${ingredient.chance ?? 1}`;
        sums.set(key, (sums.get(key) ?? 0) + (ingredient.amount ?? 1));
      }
    return sums;
  };
  const [many, few] = [amounts(recipe), amounts(other)];
  if (many.size !== few.size) return;
  const times = new Set([...few].map(([key, amount]) => (many.get(key) ?? 0) / amount));
  const [only] = times;
  return times.size === 1 && Number.isInteger(only) && only! > 1 ? only : undefined;
}

const collect = <Key, Value>(map: Map<Key, Value[]>, key: Key, value: Value) => {
  const values = map.get(key);
  if (values) values.push(value);
  else map.set(key, [value]);
};

/**
 * What each machine has to offer, in the order that the machines first come up.
 * An item that many recipes have is one that players know, so it comes first. That only counts
 * what came up by then: recipes arrive in order, and a finished machine should not change.
 */
export function choicesByMachine(
  recipes: readonly Recipe[],
  constraints: RecipeConstraints,
): MachineChoices[] {
  const machines = new Map<string, Recipe[]>();
  for (const recipe of recipes) collect(machines, recipe.type, recipe);
  const known = new Map<string, number>();
  return [...machines].map(([machine, own]) => {
    for (const { inputs, outputs } of own)
      for (const id of new Set([...inputs, ...outputs].map(identity)))
        known.set(id, (known.get(id) ?? 0) + 1);
    return { machine, choices: recipeChoices(own, constraints, known) };
  });
}

/** The choices that a machine leaves, the plainest first. */
function recipeChoices(
  recipes: readonly Recipe[],
  { inputs, outputs }: RecipeConstraints,
  known: ReadonlyMap<string, number>,
): RecipeChoice[] {
  const wanted = outputs.length > 0;
  const all = recipes.map((recipe) => {
    const own = uniqueBy(consumed(recipe));
    const taken = own.length ? own : uniqueBy(recipe.inputs);
    const given = uniqueBy(recipe.outputs);
    return { recipe, taken, given, result: keyOf(given) };
  });
  // Nine ores at once with another circuit are no other way to go about it.
  const batches = new Map<Recipe, Batch[]>();
  const alike = new Map<string, Recipe[]>();
  for (const { recipe, taken, result } of all)
    collect(alike, `${keyOf(taken)}\n\n${result}`, recipe);
  for (const same of alike.values()) {
    const size = ({ outputs }: Recipe) => outputs[0]?.amount ?? 0;
    const smallest: Recipe[] = [];
    for (const recipe of [...same].sort((one, other) => size(one) - size(other))) {
      const base = smallest.find((other) => timesOf(recipe, other));
      if (base) batches.get(base)!.push({ recipe, times: timesOf(recipe, base)! });
      else {
        smallest.push(recipe);
        batches.set(recipe, [{ recipe, times: 1 }]);
      }
    }
  }
  const facts = all.filter(({ recipe }) => batches.has(recipe));
  type Facts = (typeof facts)[number];

  /** With how many different results, or ingredients, something goes. */
  const company = new Map<string, Set<string>>();
  for (const { taken, given, result } of facts)
    for (const ingredient of wanted ? taken : given) {
      const id = identity(ingredient);
      if (!company.has(id)) company.set(id, new Set());
      company.get(id)!.add(wanted ? result : keyOf(taken));
    }
  const spread = (ingredient: Ingredient) => company.get(identity(ingredient))?.size ?? 1;
  const popularity = (ingredient?: Ingredient) =>
    (ingredient && known.get(identity(ingredient))) ?? 0;
  /** What every recipe of the machine takes tells nothing. */
  const everywhere = new Set(wanted && facts.length > 1 ? sharedBy(facts).map(identity) : []);

  // Asked for a use, the product is the choice. Asked for an output, near-copies share all
  // ingredients but one, and what they share must be more than an empty cell.
  let groups: Facts[][] = [];
  const results = new Map<string, Facts[]>();
  for (const fact of facts) collect(results, fact.result, fact);
  for (const same of results.values()) {
    if (!wanted) {
      groups.push(same);
      continue;
    }
    const left = new Set(same);
    const sharing = new Map<string, Facts[]>();
    for (const fact of same) {
      // Only the circuit or the mold differs.
      collect(sharing, keyOf(fact.taken), fact);
      for (const swapped of fact.taken) {
        const rest = fact.taken.filter((ingredient) => ingredient !== swapped);
        if (rest.some((ingredient) => spread(ingredient) <= HELPS * spread(swapped)))
          collect(sharing, keyOf(rest), fact);
      }
    }
    for (const near of [...sharing.values()].sort((one, other) => other.length - one.length)) {
      const group = near.filter((fact) => left.has(fact));
      if (group.length < 2) continue;
      for (const fact of group) left.delete(fact);
      groups.push(group);
    }
    for (const fact of left) groups.push([fact]);
  }

  // What a swap leaves behind can differ too, such as the ashes of a fuel. It is still a swap.
  if (wanted) {
    const joined = new Map<string, Facts[]>();
    for (const [index, group] of groups.entries())
      for (const fact of group)
        collect(joined, group.length < 2 ? `${index}` : `\n${keyOf(sharedBy(group))}`, fact);
    groups = [...joined.values()];
  }

  /** What could name a choice, the most telling first. What its recipes swap can't. */
  const telling = (group: Facts[]) => {
    const own = wanted ? sharedBy(group) : group[0]!.given;
    const open = own.filter((ingredient) => !accepts(ingredient, [...inputs, ...outputs]));
    const named = open.length ? open : own;
    const least = Math.min(...named.map(spread));
    const rank = (ingredient: Ingredient) =>
      (spread(ingredient) > HELPS * least || everywhere.has(identity(ingredient)) ? 2 : 0) +
      (isFluid(ingredient) ? 1 : 0);
    return [...named].sort(
      (one, other) => rank(one) - rank(other) || (wanted ? spread(one) - spread(other) : 0),
    );
  };

  const choices = groups.map((group) => {
    const shared = new Set(sharedBy(group).map(identity));
    const swapsOf = ({ taken }: Facts) =>
      taken.filter((ingredient) => !shared.has(identity(ingredient)));
    const own = [...group].sort(
      (one, other) => popularity(swapsOf(other)[0]) - popularity(swapsOf(one)[0]),
    );
    const swaps = own.map(swapsOf);
    const first = own[0]!;
    const target = first.given.find((ingredient) => accepts(ingredient, outputs));
    const candidates = telling(group);
    const recycles = group.every(({ recipe }) => isRecycling(recipe.neiHandlerId));
    return {
      candidates,
      recycles,
      tools: wanted ? first.recipe.inputs.filter(({ amount }) => amount === 0) : [],
      order: [
        wanted && recycles ? 1 : 0,
        // A sure result before a chance of one, and the thing itself before a mix with it in it.
        wanted ? 1 - Math.min(1, target?.chance ?? 1) : 0,
        wanted ? first.given.length : 0,
        wanted ? first.taken.length : 0,
        -popularity(candidates[0]),
        first.recipe.order ?? 0,
      ],
      recipes: own.map(({ recipe }) => recipe),
      swaps: own.map(({ recipe }, index) => {
        const [swap, next] = swaps[index]!;
        const again = swaps.filter((other) => {
          const [one] = other;
          return one && swap && identity(one) === identity(swap);
        });
        if (swap && again.length < 2) return [swap];
        const tool = recipe.inputs.find(({ amount }) => amount === 0);
        return [swap, next ?? tool].filter((ingredient) => ingredient !== undefined);
      }),
    };
  });
  choices.sort((one, other) => {
    const at = one.order.findIndex((value, index) => value !== other.order[index]);
    return at < 0 ? 0 : one.order[at]! - other.order[at]!;
  });
  // Those that go by the same name also say what sets them apart, twice at most.
  const names = choices.map(({ candidates }) => candidates.slice(0, 1));
  for (let round = 0; round < 2; round++) {
    const alike = new Map<string, number[]>();
    names.forEach((name, index) => collect(alike, keyOf(name), index));
    for (const same of alike.values()) {
      if (same.length < 2) continue;
      const shares = new Map<string, number>();
      for (const index of same)
        for (const ingredient of choices[index]!.candidates)
          shares.set(identity(ingredient), (shares.get(identity(ingredient)) ?? 0) + 1);
      const share = (ingredient: Ingredient) => shares.get(identity(ingredient))!;
      for (const index of same) {
        const [next] = choices[index]!.candidates.filter(
          (ingredient) => !names[index]!.includes(ingredient),
        ).sort((one, other) => share(one) - share(other));
        // A circuit or a mold tells the least, but it can be all that differs.
        const name = next ?? choices[index]!.tools[0];
        if (name) names[index]!.push(name);
      }
    }
  }
  return choices.map(({ recipes, swaps }, index) => ({
    names: names[index]!,
    recipes,
    swaps,
    batches: recipes.map((recipe) => batches.get(recipe)!),
  }));
}

/** A recipe in the row of a machine, by what tells it from the others there. */
export interface RecipeOption {
  recipe: Recipe;
  /** What it does differently from the one before it. */
  kind: 'choices' | 'swaps' | 'batches';
  /** What names it, the most telling first. */
  ingredients: Ingredient[];
  times: number;
}

/** Every recipe of a machine in one row: one of each choice first, then what those swap. */
export function recipeOptions(choices: readonly RecipeChoice[]): RecipeOption[] {
  const first: RecipeOption[] = [];
  const rest: RecipeOption[] = [];
  for (const { names, recipes, swaps, batches } of choices)
    for (const [index, sizes] of batches.entries())
      for (const [size, { recipe, times }] of sizes.entries()) {
        // A single choice names nothing that its recipes don't share.
        const own = choices.length > 1 ? names : [];
        const swap = recipes.length > 1 && (index || !own.length) ? swaps[index]! : [];
        const ingredients = [...own.slice(0, swap.length ? 1 : 2), ...swap];
        (index || size ? rest : first).push({
          recipe,
          kind: size ? 'batches' : index || choices.length < 2 ? 'swaps' : 'choices',
          ingredients: ingredients.length ? ingredients : names,
          times,
        });
      }
  return [...first, ...rest];
}
