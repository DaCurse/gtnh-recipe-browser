/** Decides which topics get a page. `exceptions.ts` adds and drops single ones. */
import type { PackedRecipe, PackedRecipeType } from '../../src/lib/dataset/datasetSchema';
import { byPublishedOrder } from '../../src/lib/dataset/store/recordOrder';
import type { TopicGroup } from '../../src/lib/topics/topicGroups';
import { recipeTypeCrafters } from '../../src/lib/recipes/recipePresentation';
import type { TopicDataset } from './dataset';
import { EXCEPTIONS } from './exceptions';
import { BASE_FORMS, isLooseForm, materialForm } from './forms';
import { isPastime, relevanceOf, type Relevance } from './relevance';
import type { SlugEntry } from './slugs';

export interface Topic {
  group: TopicGroup;
  name: string;
  /**
   * Shown first and opened by the button into the app. The structure, the first recipe and what it
   * runs are those of this item, not of another one with its name.
   */
  mainItem: string;
  /** Tells the topic apart in other versions. No other topic of the group has any of these. */
  identity: string[];
  /** Every item and fluid the page is about. */
  items: string[];
  /** Items by form, for a material or chemical. */
  forms?: ReadonlyMap<string, string[]>;
  /** What a machine runs. */
  recipeTypes?: string[];
  relevance: Relevance;
  reason: Reason;
}

/**
 * Why there is a page: the rule of the group lets it in, its relevance does, it had one before, or
 * `exceptions.ts` names it.
 */
export type Reason = 'rule' | 'relevant' | 'kept' | 'added';

/** Something that could have a page, but has none. */
export type LeftOut = Pick<Topic, 'group' | 'name' | 'mainItem' | 'identity' | 'relevance'>;

/** Machines that take things apart or only move them. */
const HANDLING = new Set([
  'Macerator',
  'Fluid Extractor',
  'Arc Furnace',
  'Packager',
  'Unpackager',
  'Forge Hammer',
  'Industrial Chisel',
  'Item aspects',
]);
const MATERIAL_FORMS = 3;
const MACHINE_RECIPES = 10;
/** Enough to recognize a component by, also when some of its many colors go. */
const IDENTITY_ITEMS = 8;
/** A new page needs this relevance. See `relevance.ts`. */
export const ENOUGH = 1;
/**
 * A page that is already there needs only this much, which is less than one quest. A topic close to
 * the limit would otherwise come and go with every version.
 */
export const KEEP = 0.3;
/**
 * A dictionary with more items than this stands for a whole kind of thing, such
 * as any plank. Its recipes don't make one of its items important.
 */
const NARROW_DICTIONARY = 10;

const TIER_NAMES = [
  'ULV',
  'LV',
  'MV',
  'HV',
  'EV',
  'IV',
  'LuV',
  'ZPM',
  'UV',
  'UHV',
  'UEV',
  'UIV',
  'UMV',
  'UXV',
  'MAX',
];
const TIERS = `(?:${TIER_NAMES.join('|')})`;
const VOLTAGE =
  '(?:(?:Ultra|Extended|Mega|Highly|Extremely|Insanely) )*(?:Low|Medium|High|Extreme|Insane|Ludicrous|ZPM|Ultimate|Maximum) Voltage';
const NUMBER = '(?:[IVX]+|\\d+)';
const COLORS =
  '(?:White|Orange|Magenta|Light Blue|Yellow|Lime|Pink|Light Gray|Gray|Cyan|Purple|Blue|Brown|Green|Red|Black)';
const VARIANT = new RegExp(
  [
    `\\b${VOLTAGE}\\s+`,
    `\\s*\\(${TIERS}\\+?\\)`,
    `\\b${TIERS}\\b\\s*`,
    `\\s*\\(?\\b(?:Mk|Tier)[ -]?${NUMBER}\\)?`,
    `\\s+${NUMBER}$`,
    `\\b${COLORS}\\s+`,
  ].join('|'),
  'g',
);

/** What tiers and colors of one thing have in common: `Electric Motor (LV)` is an Electric Motor. */
export function commonName(name: string): string {
  const common = name.replace(VARIANT, ' ').replace(/\s+/g, ' ').trim();
  return common.length > 2 ? common : name;
}

/** The voltage tier that a name ends with, or -1. */
const tierOf = (name: string) => TIER_NAMES.indexOf(/\((\w+)\+?\)$/.exec(name)?.[1] ?? '');

/** Tiers of a multiblock share a page. Its numbered models are built differently. */
const withoutVoltage = (name: string) => name.replace(new RegExp(`^${VOLTAGE}\\s+`), '');

/** Variants with NBT have a fifth part, a hash. */
const isPlainItem = (id: string) => id.startsWith('i:') && !/:[0-9a-f]{40}$/.test(id);

/** Marks a scan that teaches an assembly line how to build something. */
const RESEARCH = -201;

/** Leaves out taking things apart, recycling, research and filling containers with a fluid. */
function isRealRecipe(
  recipe: Pick<PackedRecipe, 'recipeTypeId' | 'gt' | 'inputs' | 'outputs'>,
  type: Pick<PackedRecipeType, 'name'>,
) {
  const movesFluid = () =>
    [...recipe.inputs, ...recipe.outputs].some(({ goodsId }) => goodsId.startsWith('f:'));
  return (
    !HANDLING.has(type.name) &&
    !(type.name === 'Canner' && movesFluid()) &&
    recipe.gt?.specialValue !== RESEARCH &&
    !recipe.gt?.metadata.some(({ key, value }) => key === 'recycle' && value === 1)
  );
}

/**
 * Items with one name can be an old and a new model, tiers, or things of different mods. A page is
 * about one that stays in the game and can be made. A larger number is a worse choice.
 */
const unfitness = (id: string, { deprecated }: TopicDataset, { makes }: RecipeLinks) =>
  Number(deprecated.has(id)) * 2 + Number(!makes.has(id));

function multimap<K, V>() {
  const map = new Map<K, Set<V>>();
  return {
    map,
    add(key: K, value: V) {
      const values = map.get(key);
      if (values) values.add(value);
      else map.set(key, new Set([value]));
    },
    get: (key: K): ReadonlySet<V> => map.get(key) ?? new Set(),
  };
}

/** Real recipes by what they make and use, as positions in the dataset. */
export interface RecipeLinks {
  makes: ReadonlyMap<string, ReadonlySet<number>>;
  uses: ReadonlyMap<string, ReadonlySet<number>>;
}

export function linkRecipes({ recipes, recipeTypes, groups }: TopicDataset): RecipeLinks {
  const types = new Map(recipeTypes.map((type) => [type.id, type]));
  const makes = multimap<string, number>();
  const uses = multimap<string, number>();
  for (const [index, recipe] of recipes.entries()) {
    if (!isRealRecipe(recipe, types.get(recipe.recipeTypeId)!)) continue;
    for (const { goodsId } of recipe.outputs) makes.add(goodsId, index);
    for (const { goodsId, kind } of recipe.inputs) {
      if (kind === 'item' || kind === 'fluid') uses.add(goodsId, index);
      else {
        const members = groups.get(goodsId)?.itemIds ?? [];
        if (members.length <= NARROW_DICTIONARY) for (const id of members) uses.add(id, index);
      }
    }
  }
  return { makes: makes.map, uses: uses.map };
}

/** How many real recipes an item is in. */
const activity = (id: string, { makes, uses }: RecipeLinks) =>
  (makes.get(id)?.size ?? 0) + (uses.get(id)?.size ?? 0);

const FORM_IN_NAME = /^(?:Molten|1x)\s+|\s+(?:Ingot|Dust|Plate|Wire|Cell)$/g;

/** What the rules of all groups ask about a topic. */
interface Judge {
  rate(items: readonly string[]): Relevance;
  /** Whether one of the items or recipe types has a page in the group. */
  isPublished(group: TopicGroup, identity: readonly string[]): boolean;
  leaveOut(candidate: LeftOut): void;
}

/** Materials and chemicals, from the ore dictionary names of solids and of filled cells. */
function substances(data: TopicDataset, links: RecipeLinks, judge: Judge): Topic[] {
  const { names, details } = data;
  const formsOf = new Map<string, Map<string, Set<string>>>();
  const materialsOf = multimap<string, string>();
  for (const id of names.keys()) {
    if (!isPlainItem(id)) continue;
    for (const dictionary of details.get(id)?.oreDictionaryIds ?? []) {
      const found = materialForm(dictionary);
      if (!found) continue;
      const forms = formsOf.get(found.material) ?? new Map<string, Set<string>>();
      formsOf.set(found.material, forms);
      forms.set(found.form, (forms.get(found.form) ?? new Set()).add(id));
      if (BASE_FORMS.includes(found.form)) materialsOf.add(id, found.material);
    }
  }
  // Aluminium is also in the dictionaries as Aluminum. The spelling with more forms wins.
  const spellings = new Map<string, string>();
  for (const found of materialsOf.map.values()) {
    if (found.size < 2) continue;
    const [first, ...others] = [...found].sort(
      (left, right) =>
        formsOf.get(right)!.size - formsOf.get(left)!.size || byPublishedOrder(left, right),
    );
    for (const other of others) spellings.set(other, first!);
  }
  for (const [other, material] of spellings) {
    const target = formsOf.get(spellings.get(material) ?? material)!;
    for (const [form, ids] of formsOf.get(other) ?? [])
      target.set(form, new Set([...(target.get(form) ?? []), ...ids]));
    formsOf.delete(other);
  }

  const busiestFirst = (ids: Iterable<string>) =>
    [...ids].sort(
      (left, right) =>
        activity(right, links) - activity(left, links) || byPublishedOrder(left, right),
    );
  const isMade = (ids: Iterable<string>) => [...ids].some((id) => links.makes.has(id));

  const topics: Topic[] = [];
  const claimedFluids = new Set<string>();
  const materialNames = new Set<string>();
  /** Fluids that aren't a form of a material, by name. */
  const chemicals = new Map<string, { fluids: Set<string>; forms: Map<string, string[]> }>();
  for (const forms of formsOf.values()) {
    const sorted = new Map([...forms].map(([form, ids]) => [form, busiestFirst(ids)]));
    const fluids = new Map<string, string>();
    for (const form of ['cell', 'cellMolten', 'cellPlasma'])
      for (const id of sorted.get(form) ?? []) {
        const fluid = details.get(id)?.container?.fluidId;
        if (fluid && names.has(fluid)) fluids.set(fluid, form);
      }
    const items = [...new Set([...sorted.values()].flat())];
    const base = BASE_FORMS.find((form) => sorted.has(form));
    if (!base) continue;
    const mainItem = sorted.get(base)![0]!;
    const identity = [
      ...new Set(BASE_FORMS.flatMap((form) => sorted.get(form)?.[0] ?? [])),
      ...fluids.keys(),
    ];
    const hasForms =
      forms.size >= MATERIAL_FORMS && [...forms.keys()].some((form) => !isLooseForm(form));
    if (hasForms || judge.isPublished('materials', identity)) {
      const all = [...items, ...fluids.keys()];
      if (!isMade(all)) continue;
      const relevance = judge.rate(all);
      // Runoff and other waste is only dust, in three sizes.
      if (
        !relevance.score &&
        [...forms.keys()].every((form) => /^dust(?:Small|Tiny)?$/.test(form))
      ) {
        judge.leaveOut({
          group: 'materials',
          name: names.get(mainItem)!.replace(FORM_IN_NAME, ''),
          mainItem,
          identity,
          relevance,
        });
        continue;
      }
      const name = names.get(mainItem)!.replace(FORM_IN_NAME, '');
      materialNames.add(name);
      for (const fluid of fluids.keys()) claimedFluids.add(fluid);
      topics.push({
        group: 'materials',
        name,
        mainItem,
        identity,
        items: all,
        forms: sorted,
        relevance,
        reason: hasForms ? 'rule' : 'kept',
      });
    } else if (fluids.size) {
      const [main] = fluids.keys();
      const name = names.get(main!)!;
      const chemical = chemicals.get(name) ?? { fluids: new Set(), forms: new Map() };
      chemicals.set(name, chemical);
      for (const fluid of fluids.keys()) {
        chemical.fluids.add(fluid);
        claimedFluids.add(fluid);
      }
      for (const [form, ids] of sorted)
        chemical.forms.set(form, [...(chemical.forms.get(form) ?? []), ...ids]);
    }
  }
  for (const [id, name] of names) {
    if (!id.startsWith('f:') || claimedFluids.has(id)) continue;
    // Tinkers' Construct has molten metals of its own.
    if (materialNames.has(name.replace(FORM_IN_NAME, ''))) {
      const metal = name.replace(FORM_IN_NAME, '');
      topics.find((topic) => topic.name === metal)!.items.push(id);
      continue;
    }
    const chemical = chemicals.get(name) ?? { fluids: new Set(), forms: new Map() };
    chemicals.set(name, chemical);
    chemical.fluids.add(id);
  }
  for (const [name, { fluids, forms }] of chemicals) {
    const sorted = busiestFirst(fluids);
    const items = [...new Set([...sorted, ...[...forms.values()].flat()])];
    const chemical = {
      group: 'chemicals' as const,
      name,
      mainItem: sorted[0]!,
      identity: sorted,
      items,
      relevance: judge.rate(items),
    };
    // Fluids without a known use stay: the export doesn't say which condensate a recipe needs, or
    // what a turbine burns. Lava and Air come from the world.
    const isIdle = !chemical.relevance.score && isPastime(sorted[0]!);
    const reason =
      isMade(fluids) && !isIdle
        ? 'rule'
        : chemical.relevance.score >= ENOUGH
          ? 'relevant'
          : chemical.relevance.score >= KEEP && judge.isPublished('chemicals', sorted)
            ? 'kept'
            : undefined;
    if (reason) topics.push({ ...chemical, forms, reason });
    else judge.leaveOut(chemical);
  }
  return topics;
}

/** One topic for all recipe types of the same crafters, such as shaped and shapeless crafting. */
function machines(
  { recipes, recipeTypes, names, multiblocks: structures }: TopicDataset,
  judge: Judge,
): Topic[] {
  const counts = new Map<string, number>();
  for (const { recipeTypeId } of recipes)
    counts.set(recipeTypeId, (counts.get(recipeTypeId) ?? 0) + 1);
  const controllers = new Set(structures.map(({ controller }) => controller));
  return recipeTypes.flatMap((type): Topic[] => {
    const crafters = recipeTypeCrafters(type)
      .map(({ id }) => id)
      .filter((id) => names.has(id));
    const runs = counts.get(type.id) ?? 0;
    if (!crafters.length || !runs) return [];
    const rated = judge.rate(crafters);
    const machine = {
      group: 'machines' as const,
      name: type.name,
      mainItem: type.defaultCrafter?.id ?? crafters[0]!,
      identity: [type.id, ...type.singleblocks.map(({ id }) => id)],
      relevance: { ...rated, runs, score: rated.score + runs / MACHINE_RECIPES },
    };
    // The page of a multiblock already shows the few recipes that it runs.
    const hasPage = crafters.some((id) => controllers.has(id));
    const reason =
      runs >= MACHINE_RECIPES
        ? 'rule'
        : machine.relevance.score >= ENOUGH && !hasPage
          ? 'relevant'
          : judge.isPublished('machines', machine.identity)
            ? 'kept'
            : undefined;
    if (reason) return [{ ...machine, items: crafters, recipeTypes: [type.id], reason }];
    if (!hasPage) judge.leaveOut(machine);
    return [];
  });
}

/** A structure can be named after the block it is made of: `Coke Oven Brick` builds a Coke Oven. */
function structureName({ name, controller, structure }: TopicDataset['multiblocks'][number]) {
  const blocks = structure.components(structure.cells(structure.defaults()));
  const isPlainBlock = blocks.some(({ goods, group }) => goods === controller && group === 'block');
  return isPlainBlock ? name.replace(/ (?:Brick|Siding)$/, '') : withoutVoltage(name);
}

/** Tiers and old models of a multiblock share a page. */
function multiblocks(data: TopicDataset, links: RecipeLinks, judge: Judge): Topic[] {
  const { deprecated } = data;
  return [...multiblockNames(data)].map(([name, ids]) => {
    const identity = [...ids];
    const items = identity.toSorted(
      (left, right) => Number(deprecated.has(left)) - Number(deprecated.has(right)),
    );
    // Not every tier can be made.
    const [mainItem] = items.toSorted(
      (left, right) => unfitness(left, data, links) - unfitness(right, data, links),
    );
    return {
      group: 'multiblocks',
      name,
      mainItem: mainItem!,
      identity,
      items,
      relevance: judge.rate(items),
      reason: 'rule',
    };
  });
}

/** Controllers by the name of their page. */
function multiblockNames({ multiblocks: all }: TopicDataset): ReadonlyMap<string, Set<string>> {
  const controllers = multimap<string, string>();
  const names = new Set(all.map(({ name }) => name));
  for (const multiblock of all) {
    const name = structureName(multiblock);
    const mod = multiblock.controller.split(':')[1];
    // Another mod can have a multiblock with this name.
    const taken = name !== multiblock.name && names.has(name);
    controllers.add(taken ? `${name} (${mod})` : name, multiblock.controller);
  }
  return controllers.map;
}

/** Everything else that recipes, quests and multiblocks need enough. */
function components(
  data: TopicDataset,
  links: RecipeLinks,
  covered: ReadonlySet<string>,
  added: ReadonlySet<string>,
  judge: Judge,
): Topic[] {
  const { names, details } = data;
  const families = multimap<string, string>();
  for (const [id, name] of names)
    if (isPlainItem(id) && !covered.has(id) && !details.get(id)?.container)
      families.add(commonName(name), id);
  const topics: Topic[] = [];
  for (const [common, ids] of families.map) {
    const items = [...ids];
    const relevance = judge.rate(items);
    // Water in a multiblock and keys from chests have nothing that a page could show.
    if (!relevance.recipes && !items.some((id) => links.makes.has(id))) continue;
    // `Clay` before `Light Blue Clay`, and the lowest tier of a motor before those of other mods.
    const place = (id: string) => {
      const tier = tierOf(names.get(id)!);
      return names.get(id) === common ? -1 : tier < 0 ? TIER_NAMES.length : tier;
    };
    const ordered = items.sort((left, right) => place(left) - place(right));
    const least = Math.min(...items.map((id) => unfitness(id, data, links)));
    const fit = ordered.filter((id) => unfitness(id, data, links) === least);
    // Mods have different things of one name. The one that most recipes have is meant, which can
    // be the lowest tier: IC2 has an Electric Motor without one.
    const lowestTier = fit.find((id) => tierOf(names.get(id)!) >= 0);
    const [mainItem] = fit
      .filter((id) => names.get(id) === names.get(fit[0]!) || id === lowestTier)
      .sort((left, right) => activity(right, links) - activity(left, links));
    const component = {
      group: 'components' as const,
      name: items.length > 1 ? common : names.get(items[0]!)!,
      mainItem: mainItem!,
      identity: ordered.slice(0, IDENTITY_ITEMS),
      relevance,
    };
    const reason = items.some((id) => added.has(id))
      ? 'added'
      : relevance.score >= ENOUGH
        ? 'relevant'
        : relevance.score >= KEEP && judge.isPublished('components', component.identity)
          ? 'kept'
          : undefined;
    if (reason)
      topics.push({
        ...component,
        items: [mainItem!, ...ordered.filter((id) => id !== mainItem)],
        reason,
      });
    else judge.leaveOut(component);
  }
  return topics;
}

/** The items of a multiblock, by the names of the multiblocks that need them. */
function structuresByItem(data: TopicDataset): ReadonlyMap<string, ReadonlySet<string>> {
  const nameOf = new Map(
    [...multiblockNames(data)].flatMap(([name, ids]) => [...ids].map((id) => [id, name] as const)),
  );
  const found = multimap<string, string>();
  for (const { controller, structure } of data.multiblocks)
    for (const { goods } of structure.components(structure.cells(structure.defaults())))
      if (goods !== controller) found.add(goods, nameOf.get(controller)!);
  return found.map;
}

/**
 * Finds the topics with a page, and what comes close. A topic of `published` stays more easily than
 * a new one comes in.
 */
export function chooseTopics(
  data: TopicDataset,
  links: RecipeLinks,
  published: readonly SlugEntry[] = [],
  { skip, add } = EXCEPTIONS,
): { topics: Topic[]; leftOut: LeftOut[] } {
  const known = new Set(
    published
      .filter(({ lastVersion }) => !lastVersion)
      .flatMap(({ group, identity }) => identity.map((id) => `${group}/${id}`)),
  );
  const leftOut: LeftOut[] = [];
  const judge: Judge = {
    rate: relevanceOf({
      data,
      links,
      commonName,
      structuresWith: structuresByItem(data),
      crafters: new Set(
        data.recipeTypes.flatMap((type) => recipeTypeCrafters(type).map(({ id }) => id)),
      ),
    }),
    isPublished: (group, identity) => identity.some((id) => known.has(`${group}/${id}`)),
    leaveOut: (candidate) => leftOut.push(candidate),
  };
  const ruled = [
    ...substances(data, links, judge),
    ...machines(data, judge),
    ...multiblocks(data, links, judge),
  ];
  const covered = new Set(ruled.flatMap(({ items }) => items));
  const all = [...ruled, ...components(data, links, covered, new Set(add), judge)];
  const nameOf = ({ group, name }: LeftOut) => `${group}/${name}`;
  const names = new Set(all.map(nameOf));
  const inComponents = new Set(
    all.filter(({ group }) => group === 'components').flatMap(({ items }) => items),
  );
  const wrong = [
    ...skip.filter((name) => !names.has(name)),
    ...add.filter((id) => !inComponents.has(id)),
  ];
  if (wrong.length) throw new Error(`Exceptions for no topic: ${wrong.join(', ')}`);
  return { topics: all.filter((topic) => !skip.includes(nameOf(topic))), leftOut };
}
