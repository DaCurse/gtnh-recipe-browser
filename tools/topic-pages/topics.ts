/** Decides which topics get a page. `exceptions.ts` adds and drops single ones. */
import type { PackedRecipe, PackedRecipeType } from '../../src/lib/dataset/datasetSchema';
import { byPublishedOrder } from '../../src/lib/dataset/store/recordOrder';
import type { TopicGroup } from '../../src/lib/topics/topicGroups';
import { recipeTypeCrafters } from '../../src/lib/recipes/recipePresentation';
import type { TopicDataset } from './dataset';
import { EXCEPTIONS } from './exceptions';
import { BASE_FORMS, isLooseForm, materialForm } from './forms';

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
}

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
/** A mod of blocks for building, which are made from each other. Such a recipe isn't a use. */
const DECORATION_MOD = 'Ztones';
const COMPONENT_USES = 20;
const COMPONENT_QUESTS = 3;
const COMPONENT_MULTIBLOCKS = 2;
/**
 * A dictionary with more items than this stands for a whole kind of thing, such
 * as any plank. Its recipes don't make one of its items important.
 */
const NARROW_DICTIONARY = 10;
/** Any item of a dictionary this large will do, so none of them is important by itself. */
const INTERCHANGEABLE = 50;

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

/** Materials and chemicals, from the ore dictionary names of solids and of filled cells. */
function substances(data: TopicDataset, links: RecipeLinks): Topic[] {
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
    if (forms.size >= MATERIAL_FORMS && [...forms.keys()].some((form) => !isLooseForm(form))) {
      if (!isMade([...items, ...fluids.keys()])) continue;
      const name = names.get(mainItem)!.replace(FORM_IN_NAME, '');
      materialNames.add(name);
      for (const fluid of fluids.keys()) claimedFluids.add(fluid);
      topics.push({
        group: 'materials',
        name,
        mainItem,
        identity: [
          ...new Set(BASE_FORMS.flatMap((form) => sorted.get(form)?.[0] ?? [])),
          ...fluids.keys(),
        ],
        items: [...items, ...fluids.keys()],
        forms: sorted,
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
    if (!isMade(fluids)) continue;
    const sorted = busiestFirst(fluids);
    topics.push({
      group: 'chemicals',
      name,
      mainItem: sorted[0]!,
      identity: sorted,
      items: [...new Set([...sorted, ...[...forms.values()].flat()])],
      forms,
    });
  }
  return topics;
}

/** One topic for all recipe types of the same crafters, such as shaped and shapeless crafting. */
function machines({ recipes, recipeTypes, names }: TopicDataset): Topic[] {
  const counts = new Map<string, number>();
  for (const { recipeTypeId } of recipes)
    counts.set(recipeTypeId, (counts.get(recipeTypeId) ?? 0) + 1);
  return recipeTypes
    .filter(({ id }) => (counts.get(id) ?? 0) >= MACHINE_RECIPES)
    .flatMap((type): Topic[] => {
      const crafters = recipeTypeCrafters(type)
        .map(({ id }) => id)
        .filter((id) => names.has(id));
      return crafters.length
        ? [
            {
              group: 'machines',
              name: type.name,
              mainItem: type.defaultCrafter?.id ?? crafters[0]!,
              identity: [type.id, ...type.singleblocks.map(({ id }) => id)],
              items: crafters,
              recipeTypes: [type.id],
            },
          ]
        : [];
    });
}

/** A structure can be named after the block it is made of: `Coke Oven Brick` builds a Coke Oven. */
function structureName({ name, controller, structure }: TopicDataset['multiblocks'][number]) {
  const blocks = structure.components(structure.cells(structure.defaults()));
  const isPlainBlock = blocks.some(({ goods, group }) => goods === controller && group === 'block');
  return isPlainBlock ? name.replace(/ (?:Brick|Siding)$/, '') : withoutVoltage(name);
}

/** Tiers and old models of a multiblock share a page. */
function multiblocks(data: TopicDataset, links: RecipeLinks): Topic[] {
  const { multiblocks: all, deprecated } = data;
  const controllers = multimap<string, string>();
  const names = new Set(all.map(({ name }) => name));
  for (const multiblock of all) {
    const name = structureName(multiblock);
    const mod = multiblock.controller.split(':')[1];
    // Another mod can have a multiblock with this name.
    const taken = name !== multiblock.name && names.has(name);
    controllers.add(taken ? `${name} (${mod})` : name, multiblock.controller);
  }
  return [...controllers.map].map(([name, ids]) => {
    const identity = [...ids];
    const items = identity.toSorted(
      (left, right) => Number(deprecated.has(left)) - Number(deprecated.has(right)),
    );
    // Not every tier can be made.
    const [mainItem] = items.toSorted(
      (left, right) => unfitness(left, data, links) - unfitness(right, data, links),
    );
    return { group: 'multiblocks', name, mainItem: mainItem!, identity, items };
  });
}

/** Everything else that many recipes, several quests or multiblocks need. */
function components(
  data: TopicDataset,
  links: RecipeLinks,
  covered: ReadonlySet<string>,
  added: ReadonlySet<string>,
): Topic[] {
  const { names, details, groups, quests, recipes, multiblocks: structures } = data;
  const structuresWith = new Map<string, number>();
  for (const { structure } of structures)
    for (const { goods } of structure.components(structure.cells(structure.defaults())))
      structuresWith.set(goods, (structuresWith.get(goods) ?? 0) + 1);
  const isInterchangeable = (id: string) =>
    details
      .get(id)
      ?.oreDictionaryIds.some((group) => groups.get(group)!.itemIds.length > INTERCHANGEABLE);
  const isDecorating = (recipe: number) =>
    recipes[recipe]!.outputs.every(({ goodsId }) => goodsId.split(':')[1] === DECORATION_MOD);
  const families = multimap<string, string>();
  for (const [id, name] of names)
    if (isPlainItem(id) && !covered.has(id) && !details.get(id)?.container)
      families.add(commonName(name), id);
  const topics: Topic[] = [];
  for (const [common, ids] of families.map) {
    const items = [...ids];
    if (!items.some((id) => links.makes.has(id))) continue;
    const special = items.filter((id) => !isInterchangeable(id));
    const used = new Set(special.flatMap((id) => [...(links.uses.get(id) ?? [])]));
    const uses = [...used].filter((recipe) => !isDecorating(recipe)).length;
    const asked = items.reduce((count, id) => count + (quests.get(id) ?? 0), 0);
    const built = Math.max(0, ...special.map((id) => structuresWith.get(id) ?? 0));
    const isAdded = items.some((id) => added.has(id));
    if (
      !isAdded &&
      uses < COMPONENT_USES &&
      asked < COMPONENT_QUESTS &&
      built < COMPONENT_MULTIBLOCKS
    )
      continue;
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
    topics.push({
      group: 'components',
      name: items.length > 1 ? common : names.get(items[0]!)!,
      mainItem: mainItem!,
      identity: ordered.slice(0, IDENTITY_ITEMS),
      items: [mainItem!, ...ordered.filter((id) => id !== mainItem)],
    });
  }
  return topics;
}

export function findTopics(
  data: TopicDataset,
  links = linkRecipes(data),
  { skip, add } = EXCEPTIONS,
): Topic[] {
  const ruled = [...substances(data, links), ...machines(data), ...multiblocks(data, links)];
  const covered = new Set(ruled.flatMap(({ items }) => items));
  const topics = [...ruled, ...components(data, links, covered, new Set(add))];
  const nameOf = ({ group, name }: Topic) => `${group}/${name}`;
  const names = new Set(topics.map(nameOf));
  const known = new Set(
    topics.filter(({ group }) => group === 'components').flatMap(({ items }) => items),
  );
  const wrong = [...skip.filter((name) => !names.has(name)), ...add.filter((id) => !known.has(id))];
  if (wrong.length) throw new Error(`Exceptions for no topic: ${wrong.join(', ')}`);
  return topics.filter((topic) => !skip.includes(nameOf(topic)));
}
