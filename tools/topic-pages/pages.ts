/** Fills in the pages of topics. */
import type { PackedRecipeType } from '../../src/lib/dataset/datasetSchema';
import {
  recipeTypeCrafters,
  recipeTypeMachineCapabilities,
} from '../../src/lib/recipes/recipePresentation';
import { voltageTierName } from '../../src/lib/recipes/recipeMetadata';
import type { Component } from '../../src/lib/multiblocks/structure';
import type {
  TopicCell,
  TopicLink,
  TopicContent,
  TopicExtra,
  TopicIngredient,
  TopicPanel,
  TopicSection,
} from '../../src/lib/topics/topicContent';
import type { TopicDataset } from './dataset';
import { compareForms, isShape, formLabel } from './forms';
import { recipeWriter } from './recipeText';
import { slugPath, type SlugEntry } from './slugs';
import { describeStructure } from './structureText';
import type { TopicGroup } from '../../src/lib/topics/topicGroups';
import { commonName, type RecipeLinks, type Topic } from './topics';

const MOST_RECIPES = 40;
/** So that one machine with many recipes doesn't hide the others. */
const RECIPES_OF_ONE_MACHINE = 6;
/** UU-Matter alone makes this many things and more, which says little about any of them. */
const MOST_FROM_ONE = 24;
/** Taking something apart that is made of this many things is not the way to get one of them. */
const MOST_PARTS = 3;
/** Recipes with more outputs, such as those of whole planets, are drawn only where there is no other. */
const MOST_DRAWN_OUTPUTS = 16;
/** The machines that are there to shape materials. The first ones are shown first. */
export const SHAPERS = [
  'Bending Machine',
  'Extruder',
  'Forming Press',
  'Wiremill',
  'Lathe',
  'Cutting Machine',
  'Fluid Solidifier',
].map((name) => `recipeType:gregtech:${encodeURIComponent(name)}`);
/** Recipes that turn a material into another of its forms. */
const MOST_SHAPING = 16;
/** Recipes of a section that are drawn as in the game. The others are written in a line each. */
const MOST_PANELS = 4;
const MOST_PRODUCTS = 100;
const MOST_RELATED = 12;
const MOST_ROWS = 60;

const KINDS: Record<TopicGroup, string> = {
  materials: 'Material',
  machines: 'Machine',
  multiblocks: 'Multiblock',
  chemicals: 'Chemical',
  components: 'Component',
};

export interface TopicPage {
  topic: Topic;
  path: string;
  /** For search results and the browser tab, which add the name of the app. */
  title: string;
  /** The address in the app that shows the same item. */
  address: string;
  /** The structure that the app opens the item with. It lies in the folder of its own page. */
  structure?: { controller: string; picture: string };
  content: TopicContent;
}

export const PICTURE = { name: 'structure.webp', width: 1200, height: 630 };

const count = (amount: number, one: string, many = `${one}s`) =>
  `${amount.toLocaleString('en-US')} ${amount === 1 ? one : many}`;

/** Colons need no escaping here, and pages have hundreds of these. */
export const itemAddress = (id: string) =>
  `./?item=${encodeURIComponent(id).replaceAll('%3A', ':')}`;

export function pageBuilder(
  data: TopicDataset,
  links: RecipeLinks,
  topics: readonly Topic[],
  addresses: ReadonlyMap<Topic, SlugEntry>,
) {
  const { names, recipes, gtnhVersion } = data;
  const version = `GT New Horizons ${gtnhVersion}`;
  const pathOf = (topic: Topic) => `${slugPath(addresses.get(topic)!)}/`;
  const topicOf = new Map<string, Topic>();
  const machineOf = new Map<string, Topic>();
  // A controller has a page of its own, which comes before that of what it runs.
  const priority: TopicGroup[] = [
    'machines',
    'components',
    'chemicals',
    'materials',
    'multiblocks',
  ];
  for (const group of priority)
    for (const topic of topics)
      if (topic.group === group) {
        for (const id of topic.items) topicOf.set(id, topic);
        for (const type of topic.recipeTypes ?? []) machineOf.set(type, topic);
      }

  /** By the controller in the picture. An older model or another tier looks different. */
  const structureOf = new Map(
    topics
      .filter(({ group }) => group === 'multiblocks')
      .map((topic) => [topic.mainItem, topic] as const),
  );
  /** Items of a page can have the same name. */
  const variantName = (id: string) =>
    `${names.get(id)!}${data.deprecated.has(id) ? ' (deprecated)' : ''}`;

  /** The topic of the page. It doesn't link to itself. */
  let current: Topic;
  const linkTo = (id: string): TopicLink => {
    const found = topicOf.get(id);
    const topic = found === current ? undefined : found;
    return { name: names.get(id)!, href: topic ? pathOf(topic) : itemAddress(id) };
  };
  const linkToTopic = (topic: Topic): TopicLink => ({ name: topic.name, href: pathOf(topic) });
  const linkToType = (type: PackedRecipeType): TopicLink => {
    const topic = machineOf.get(type.id);
    return topic && topic !== current
      ? { ...linkToTopic(topic), name: type.name }
      : { name: type.name };
  };
  const types = new Map(data.recipeTypes.map((type) => [type.id, type]));
  const write = recipeWriter(data, linkTo);
  const uses = (id: string) => links.uses.get(id)?.size ?? 0;
  const byId = (items: readonly string[], lookup: RecipeLinks['makes']) => [
    ...new Set(items.flatMap((id) => [...(lookup.get(id) ?? [])])),
  ];
  const groupsOf = new Map<string, string[]>();
  for (const { id, itemIds } of data.groups.values())
    for (const item of itemIds) groupsOf.set(item, [...(groupsOf.get(item) ?? []), id]);
  /** The items and every group that accepts one of them. */
  const askedAs = (items: Iterable<string>) =>
    new Set([...items].flatMap((id) => [id, ...(groupsOf.get(id) ?? [])]));
  const needs = (index: number, asked: ReadonlySet<string>) =>
    recipes[index]!.inputs.some(({ goodsId }) => asked.has(goodsId));
  /** Real recipes by what they ask for, which can be a group. */
  const asking = new Map<string, number[]>();
  for (const index of new Set([...links.makes.values()].flatMap((made) => [...made])))
    for (const { goodsId } of recipes[index]!.inputs) {
      const found = asking.get(goodsId);
      if (found) found.push(index);
      else asking.set(goodsId, [index]);
    }
  const recipesWith = (topic: Topic) => [
    ...new Set([...askedAs(topic.items)].flatMap((id) => asking.get(id) ?? [])),
  ];

  /** Recipes in this order, but first a few of every machine. */
  function pick(sorted: readonly number[], limit = MOST_RECIPES) {
    const perMachine = new Map<string, number>();
    const texts = new Set<string>();
    const first: number[] = [];
    const later: number[] = [];
    for (const index of sorted) {
      const { recipeTypeId, inputs, outputs } = recipes[index]!;
      // A multiblock can repeat the recipes of a machine.
      const text = JSON.stringify([inputs, outputs]);
      if (texts.has(text)) continue;
      texts.add(text);
      const already = perMachine.get(recipeTypeId) ?? 0;
      perMachine.set(recipeTypeId, already + 1);
      (already < RECIPES_OF_ONE_MACHINE ? first : later).push(index);
    }
    const chosen = new Set([...first, ...later].slice(0, limit));
    return [...first, ...later].filter((index) => chosen.has(index));
  }

  /** What each thing makes without anything else. */
  const madeAlone = new Map<string, Set<string>>();
  const onlyInput = (index: number) => {
    const consumed = new Set(
      recipes[index]!.inputs.flatMap(({ goodsId, amount }) => (amount ? [goodsId] : [])),
    );
    return consumed.size === 1 ? [...consumed][0]! : undefined;
  };
  for (const [index, { outputs }] of recipes.entries()) {
    const input = onlyInput(index);
    if (!input) continue;
    const made = madeAlone.get(input) ?? new Set<string>();
    madeAlone.set(input, made);
    for (const { goodsId } of outputs.slice(0, 1)) made.add(goodsId);
  }
  /** Recipes that work, but that nobody would tell first. */
  const isRoundabout = (index: number) =>
    recipes[index]!.outputs.length > MOST_PARTS ||
    (madeAlone.get(onlyInput(index) ?? '')?.size ?? 0) >= MOST_FROM_ONE;

  const isRecycling = (index: number) =>
    !!recipes[index]!.neiHandlerId?.endsWith('_recycling') || has(index, 'recycle');
  const has = (index: number, key: string) =>
    !!recipes[index]!.gt?.metadata.some((entry) => entry.key === key);
  /** Taking things apart and burning them is not how anyone gets the rest. */
  const isLeftover = (index: number) => isRecycling(index) || has(index, 'fuel_value');

  /** Trades something that the game is about to remove for what replaces it. */
  const isConversion = (index: number) => data.deprecated.has(onlyInput(index) ?? '');

  /** Turns something back into what it was made of. */
  function isReturn(index: number): boolean {
    const from = onlyInput(index);
    const product = recipes[index]!.outputs[0]?.goodsId;
    if (!from || !product) return false;
    const asked = askedAs([product]);
    return [...(links.makes.get(from) ?? [])].some((way) => !isRecycling(way) && needs(way, asked));
  }

  /** What is mostly made of the topic. A few ways to make it don't count. */
  function madeOf(topic: Topic): Set<string> {
    const ways = new Map<string, number>();
    for (const index of recipesWith(topic))
      for (const id of new Set(recipes[index]!.outputs.map(({ goodsId }) => goodsId)))
        ways.set(id, (ways.get(id) ?? 0) + 1);
    return new Set(
      [...ways].flatMap(([id, amount]) =>
        amount * 2 > (links.makes.get(id)?.size ?? 0) ? [id] : [],
      ),
    );
  }

  /** Recipes that start from other things, which are not made of this one themselves. */
  function sourcesOf(topic: Topic, making: readonly number[]): number[] {
    const asked = askedAs(topic.items);
    const askedForThose = askedAs(madeOf(topic));
    return making.filter((index) => !needs(index, asked) && !needs(index, askedForThose));
  }

  /**
   * How common the rarest ingredient is, in powers of two. The usual way to make something starts
   * from things that much is made of.
   */
  const commonness = (index: number) =>
    Math.min(
      Infinity,
      ...recipes[index]!.inputs.map(({ goodsId, amount }) => {
        if (!amount) return Infinity;
        const members = data.groups.get(goodsId)?.itemIds ?? [goodsId];
        return Math.floor(Math.log2(1 + Math.max(0, ...members.slice(0, 50).map(uses))));
      }),
    );

  /** The first recipe of every machine, then the others. */
  function choosePanels(all: readonly number[], limit: number): number[] {
    const small = all.filter((index) => recipes[index]!.outputs.length <= MOST_DRAWN_OUTPUTS);
    const picked = small.length ? small : all.slice(0, 1);
    const machines = new Set<string>();
    const first = picked.filter((index) => {
      const { recipeTypeId } = recipes[index]!;
      return !machines.has(recipeTypeId) && machines.add(recipeTypeId);
    });
    const chosen = new Set([...new Set([...first, ...picked])].slice(0, limit));
    return picked.filter((index) => chosen.has(index));
  }

  const panelOf = (recipe: number, preferred?: ReadonlySet<string>): TopicPanel => {
    const packed = recipes[recipe]!;
    const { inputs, outputs } = write(packed, preferred);
    const slots = new Set(
      [...packed.inputs, ...packed.outputs].flatMap(
        // The first of a group is shown.
        ({ goodsId }) => data.groups.get(goodsId)?.itemIds[0] ?? goodsId,
      ),
    );
    return {
      recipe,
      machine: linkToType(types.get(packed.recipeTypeId)!),
      inputs,
      outputs,
      slots: [...slots].flatMap((id) => {
        const href = names.has(id) && linkTo(id).href;
        return href ? [{ id, href }] : [];
      }),
    };
  };

  /** Shows the first recipes of a section at the top of the page, and the rest where they were. */
  function showFirst(
    section: TopicSection | undefined,
    { title, others, amount }: { title: string; others: string; amount: number },
  ) {
    if (!section || !('panels' in section)) return { rest: [] };
    const panels = section.panels.slice(amount);
    const isMore = panels.length > 0 || section.more.length > 0;
    return {
      showcase: { title, panels: section.panels.slice(0, amount) },
      rest: isMore || section.extras ? [{ ...section, title: others, panels }] : [],
    };
  }

  function recipeSection(
    title: string,
    topic: Topic,
    all: readonly number[],
    picked: readonly number[],
    limit = MOST_PANELS,
  ): TopicSection {
    const preferred = new Set(topic.items);
    const panels = choosePanels(picked, limit);
    return {
      title,
      ...(picked.length < all.length && {
        note: `${picked.length} of ${all.length.toLocaleString('en-US')} shown`,
      }),
      panels: panels.map((index) => panelOf(index, preferred)),
      more: picked
        .filter((index) => !panels.includes(index))
        .map((index) => ({ ...panelOf(index, preferred), slots: [] })),
    };
  }

  function makingSections(topic: Topic, title = `How to make ${topic.name}`): TopicSection[] {
    const items = new Set(topic.items);
    const making = byId(topic.items, links.makes);
    const sources = topic.group === 'materials' ? sourcesOf(topic, making) : [];
    const madeOfIt = topic.group === 'materials' ? new Set<string>() : askedAs(madeOf(topic));
    const hot = new Set(topic.forms?.get('ingotHot'));
    const isProduct = (id: string) => topic.identity.includes(id) || hot.has(id);
    const isSolid = topic.group === 'materials' && topic.mainItem.startsWith('i:');
    // The machine that makes a material from the most things is the one meant for it.
    const usual = new Map<string, number>();
    for (const index of sources) {
      const { recipeTypeId, outputs } = recipes[index]!;
      if (isProduct(outputs[0]!.goodsId) && !isRoundabout(index) && !isLeftover(index))
        usual.set(recipeTypeId, (usual.get(recipeTypeId) ?? 0) + 1);
    }
    const rank = new Map(
      making.map((index) => {
        const { outputs, gt, recipeTypeId } = recipes[index]!;
        const product = outputs[0]!.goodsId;
        const makesMain = outputs.some(({ goodsId }) => goodsId === topic.mainItem);
        const from = onlyInput(index) ?? '';
        const swaps = topic.group !== 'materials' && (items.has(from) || madeOfIt.has(from));
        return [
          index,
          [
            // Its page has one structure, which is that of the main item.
            Number(topic.group === 'multiblocks' && !makesMain),
            Number(isLeftover(index)),
            Number(isConversion(index)),
            Number(!items.has(product)),
            // The app opens this item, and not another one with its name.
            Number(topic.group === 'components' && !makesMain),
            Number(swaps || isRoundabout(index)),
            Number(!isProduct(product)),
            Number(has(index, 'fusion_threshold')),
            Number(isSolid && product.startsWith('f:')),
            Number(topic.group !== 'materials' && product !== topic.mainItem),
            -(usual.get(recipeTypeId) ?? 0),
            -commonness(index),
            gt?.voltageTier ?? -1,
          ],
        ];
      }),
    );
    const byRank = (list: readonly number[]) =>
      [...list].sort((left, right) => {
        const [a, b] = [rank.get(left)!, rank.get(right)!];
        const at = a.findIndex((value, index) => value !== b[index]);
        return at < 0 ? left - right : a[at]! - b[at]!;
      });
    if (!making.length) return [];
    if (!sources.length) return [recipeSection(title, topic, making, pick(byRank(making)))];

    const known = new Set(sources);
    const machineOf = (index: number) => recipes[index]!.recipeTypeId;
    const shaping = byRank(making.filter((index) => !known.has(index)));
    const byForm = [...topic.forms!]
      .sort(
        ([left], [right]) =>
          Number(isShape(right)) - Number(isShape(left)) || compareForms(left, right),
      )
      .map(([form, ids]) => {
        const own = new Set(ids);
        const ways = shaping.filter((index) => own.has(recipes[index]!.outputs[0]!.goodsId));
        return { form, ways };
      });
    // Each shaping machine with a form of its own, then a recipe for each other form.
    const shaped = new Map<string, number>();
    for (const machine of SHAPERS)
      for (const { form, ways } of byForm) {
        const way = ways.find((index) => machineOf(index) === machine);
        if (way === undefined || shaped.has(form) || !isShape(form)) continue;
        shaped.set(form, way);
        break;
      }
    for (const { form, ways } of byForm) {
      if (shaped.has(form)) continue;
      const machine = SHAPERS.find((id) => ways.some((index) => machineOf(index) === id));
      const way = ways.find((index) => !machine || machineOf(index) === machine);
      if (way !== undefined) shaped.set(form, way);
    }
    const forms = [...new Set(shaped.values())].slice(0, MOST_SHAPING);
    return [
      recipeSection(title, topic, sources, pick(byRank(sources), MOST_RECIPES - forms.length)),
      ...(forms.length ? [recipeSection('Making parts', topic, shaping, forms)] : []),
    ];
  }

  /** What the items are used for, by machine. Products that much else needs come first. */
  function usesSection(topic: Topic): TopicSection | undefined {
    const items = new Set(topic.items);
    const products = new Map<string, Map<string, string>>();
    for (const index of recipesWith(topic)) {
      const { recipeTypeId, outputs } = recipes[index]!;
      const [product] = outputs;
      if (!product || items.has(product.goodsId) || !names.has(product.goodsId)) continue;
      const named = products.get(recipeTypeId) ?? new Map<string, string>();
      products.set(recipeTypeId, named);
      const { name } = linkTo(product.goodsId);
      if (!named.has(name)) named.set(name, product.goodsId);
    }
    const machines = [...products]
      .map(([type, named]) => ({
        type: types.get(type)!,
        ids: [...named.values()].sort(
          (left, right) =>
            Number(topicOf.has(right)) - Number(topicOf.has(left)) || uses(right) - uses(left),
        ),
      }))
      .sort((left, right) => right.ids.length - left.ids.length);
    if (!machines.length) return undefined;
    let share = 0;
    const shown = (limit: number) =>
      machines.reduce((sum, { ids }) => sum + Math.min(limit, ids.length), 0);
    const largest = machines[0]!.ids.length;
    while (share < largest && shown(share + 1) <= MOST_PRODUCTS) share++;
    const listed = share ? machines : machines.slice(0, MOST_PRODUCTS);
    return {
      title: 'Used in',
      lists: listed.map(({ type, ids }) => ({
        title: linkToType(type),
        links: ids.slice(0, Math.max(1, share)).map(linkTo),
        left: Math.max(0, ids.length - Math.max(1, share)),
      })),
    };
  }

  const itemCell = (id: string): TopicCell[] => [
    { links: [{ name: variantName(id), href: itemAddress(id) }] },
    { symbol: id.slice(2) },
  ];

  function formsSection({ forms, items }: Topic): TopicSection | undefined {
    const listed = new Set<string>();
    const rows = [...(forms ?? [])]
      .sort(([left], [right]) => compareForms(left, right))
      .flatMap(([form, ids]): TopicCell[][] => {
        const id = ids.find((item) => !listed.has(item));
        if (!id) return [];
        listed.add(id);
        const others = ids.length > 1 ? ` and ${ids.length - 1} more` : '';
        return [[{ text: `${formLabel(form)}${others}` }, ...itemCell(id)]];
      });
    const fluids = items.filter((id) => id.startsWith('f:'));
    rows.push(...fluids.map((id) => [{ text: 'Fluid' }, ...itemCell(id)]));
    return rows.length > 1
      ? { title: 'Items and IDs', columns: ['Form', 'Name', 'ID'], rows }
      : undefined;
  }

  function itemsSection({ items }: Topic): TopicSection | undefined {
    if (items.length < 2) return undefined;
    return {
      title: 'Variants',
      ...(items.length > MOST_ROWS && { note: `${MOST_ROWS} of ${items.length} shown` }),
      columns: ['Name', 'ID'],
      rows: items.slice(0, MOST_ROWS).map(itemCell),
    };
  }

  /** Topics that the page doesn't link to yet. */
  function topicsIn(index: number): Set<Topic> {
    const found = new Set<Topic>();
    for (const { goodsId, amount } of [...recipes[index]!.inputs, ...recipes[index]!.outputs]) {
      // Tools and batteries say little about a recipe.
      const topic = amount ? topicOf.get(goodsId) : undefined;
      if (topic) found.add(topic);
    }
    return found;
  }

  /** How many recipes a topic is in, whichever pages they are on. */
  const breadths = new Map<Topic, number>();
  for (const index of new Set([...links.makes.values()].flatMap((made) => [...made])))
    for (const topic of topicsIn(index)) breadths.set(topic, (breadths.get(topic) ?? 0) + 1);
  const breadth = (topic: Topic) => breadths.get(topic) ?? 1;

  function relatedTo(topic: Topic, content: unknown): TopicLink[] {
    const shown = JSON.stringify(content);
    const seen = new Map<Topic, number>();
    const related = [...byId(topic.items, links.makes), ...recipesWith(topic)];
    for (const index of related) {
      for (const other of topicsIn(index))
        if (other !== topic) seen.set(other, (seen.get(other) ?? 0) + 1);
    }
    // Oxygen is next to everything. Something that is mostly used here says more.
    const closeness = ([other, together]: [Topic, number]) => together / Math.sqrt(breadth(other));
    const namesakes = topics.filter((other) => other !== topic && other.name === topic.name);
    const often = [...seen]
      .sort((left, right) => closeness(right) - closeness(left))
      .map(([other]) => other);
    return [...new Set([...namesakes, ...often])]
      .filter((other) => !shown.includes(`"${pathOf(other)}"`))
      .slice(0, MOST_RELATED)
      .map((other) => ({
        ...linkToTopic(other),
        ...(other.name === topic.name && {
          name: `${other.name} (${KINDS[other.group].toLowerCase()})`,
        }),
      }));
  }

  const typesRunBy = (machine: string) =>
    data.recipeTypes.filter((type) => recipeTypeCrafters(type).some(({ id }) => id === machine));
  const recipeCounts = new Map<string, number>();
  for (const { recipeTypeId } of recipes)
    recipeCounts.set(recipeTypeId, (recipeCounts.get(recipeTypeId) ?? 0) + 1);

  type Content = Omit<TopicContent, 'related'> & { title: string; view?: 'usages'; tab?: string };

  /** The first recipes whose products have no word in common, such as two kinds of rubber. */
  function differing(sorted: readonly number[], amount: number): number[] {
    const words = new Set<string>();
    const found: number[] = [];
    for (const index of sorted) {
      const product = names.get(recipes[index]!.outputs[0]?.goodsId ?? '') ?? '';
      const own = product.toLowerCase().match(/[a-z]{3,}/g) ?? [];
      if (found.length === amount) break;
      if (own.some((word) => words.has(word))) continue;
      for (const word of own) words.add(word);
      found.push(index);
    }
    return found;
  }

  function machinePage(topic: Topic): Content {
    const [typeId] = topic.recipeTypes!;
    const type = types.get(typeId!)!;
    const crafters = recipeTypeCrafters(type).filter(({ id }) => names.has(id));
    const tiers = new Map(recipeTypeMachineCapabilities(type).map((c) => [c.id, c.maxVoltageTier]));
    const single = crafters.filter(({ role }) => role !== 'multiblock');
    const multi = crafters.filter(({ role }) => role === 'multiblock');
    const own = recipes.flatMap((recipe, index) => (recipe.recipeTypeId === typeId ? [index] : []));
    const products = new Map<string, number>();
    const rare = new Map(own.map((index) => [index, isRecycling(index) || isReturn(index)]));
    const byUse = (left: number, right: number) => Number(rare.get(left)) - Number(rare.get(right));
    const usualFirst = own.toSorted(byUse);
    for (const index of usualFirst) {
      const product = recipes[index]!.outputs[0]?.goodsId;
      if (product && names.has(product) && !products.has(names.get(product)!))
        products.set(names.get(product)!, index);
    }
    const distinct = [...products.values()];
    // Fuels and the like make nothing.
    const chosen = (distinct.length ? distinct : own)
      .sort((left, right) => {
        const weight = (index: number) => uses(recipes[index]!.outputs[0]?.goodsId ?? '');
        return byUse(left, right) || weight(right) - weight(left);
      })
      .slice(0, MOST_RECIPES);
    const examples = differing(chosen, MOST_PANELS);
    const runs = [
      ...(single.length ? [count(single.length, 'machine')] : []),
      ...(multi.length ? [count(multi.length, 'multiblock')] : []),
    ].join(' and ');
    const sections: TopicSection[] = [];
    if (crafters.length > 1 || multi.length)
      sections.push({
        title: 'Machines',
        columns: ['', 'Tier', 'Name'],
        rows: crafters.map(({ id, role }) => {
          const tier = tiers.get(id);
          return [
            { icon: id },
            {
              text:
                role === 'multiblock'
                  ? 'Multiblock'
                  : tier === undefined
                    ? ''
                    : voltageTierName(tier),
            },
            {
              links: [
                role === 'multiblock' ? linkTo(id) : { ...linkTo(id), href: itemAddress(id) },
              ],
              symbol: id.slice(2),
            },
          ];
        }),
      });
    const { showcase, rest } = showFirst(
      recipeSection('Recipes', topic, own, [...new Set([...examples, ...chosen])]),
      // Two fill the row, and one does next to a picture.
      {
        title: 'Example recipes',
        others: 'More recipes',
        amount: structureOf.has(topic.mainItem) ? 1 : 2,
      },
    );
    sections.push(...rest);
    return {
      view: 'usages',
      title: `${topic.name} recipes in GTNH ${gtnhVersion}`,
      heading: `${topic.name} recipes`,
      summary: `${count(own.length, `${topic.name} recipe`)} in ${version}${runs && `, for ${runs}`}.`,
      showcase,
      sections,
    };
  }

  function multiblockPage(topic: Topic): Content {
    const own = data.multiblocks.filter(({ controller }) => topic.items.includes(controller));
    const main = own.find(({ controller }) => controller === topic.mainItem)!;
    const structure = describeStructure(main.structure);
    const { blocks, placedHatches, count: total, size, variations, hatches } = structure;
    const row = ({ goods, name, amount }: Component, called?: string): TopicCell[] => {
      const link = names.has(goods) ? linkTo(goods) : { name };
      return [
        names.has(goods) ? { icon: goods } : {},
        { amount: amount.toLocaleString('en-US') },
        { links: [{ ...link, ...(called && { name: called }) }] },
      ];
    };
    const extras: TopicExtra[] = [];
    if (hatches.length)
      extras.push({
        title: 'Hatch positions',
        columns: ['Layer', 'Spots', 'Hatches'],
        rows: hatches.map(({ where, positions, fits }) => [
          { text: positions ? where : 'See the 3D view' },
          { amount: positions ? positions.toLocaleString('en-US') : '' },
          { text: fits },
        ]),
      });
    for (const { name, steady, values, left } of variations)
      extras.push(
        steady
          ? {
              title: `${name} ${steady.first} to ${steady.last}`,
              note: 'Added per step',
              columns: ['', 'Amount', 'Block'],
              rows: steady.added.map((block) => row(block)),
            }
          : {
              title: `Other ${name === 'Tier' ? 'tiers' : name.toLowerCase()}`,
              ...(left && { note: `${left} more in the app` }),
              columns: [name, '', 'Amount', 'Block'],
              rows: values.flatMap(({ first, last, changed }) =>
                changed.map((block, index) => [
                  ...(index
                    ? []
                    : [
                        {
                          text: first === last ? `${first}` : `${first}–\u2060${last}`,
                          ...(changed.length > 1 && { span: changed.length }),
                        },
                      ]),
                  ...row(block),
                ]),
              ),
            },
      );
    const [making] = makingSections(topic);
    if (own.length > 1 && making)
      making.extras = [
        {
          title: 'IDs',
          columns: ['Name', 'ID'],
          rows: topic.items.map(itemCell),
        },
      ];
    const others = own.length > 1 ? 'All controllers' : 'Other controller recipes';
    const { showcase, rest } = links.makes.has(topic.mainItem)
      ? showFirst(making, { title: 'How to craft the controller', others, amount: 1 })
      : { rest: making ? [{ ...making, title: others }] : [] };
    const replacements = byId([topic.mainItem], links.uses)
      .filter(isConversion)
      .map((index) => recipes[index]!.outputs[0]!.goodsId)
      .map((id) => topicOf.get(id)?.name ?? names.get(id)!);
    const status = data.deprecated.has(topic.mainItem)
      ? ` It is deprecated${replacements.length ? `, and ${replacements.join(' and ')} ${replacements.length > 1 ? 'replace' : 'replaces'} it` : ''}.`
      : '';
    return {
      tab: `nei-${main.handler}`,
      heading: `${topic.name} multiblock`,
      title: `${topic.name} multiblock in GTNH ${gtnhVersion}: blocks, hatches and recipe`,
      summary: `The ${variations.length ? 'smallest ' : ''}${topic.name} in ${version} is ${size[2]}x${size[0]}x${size[1]} (LxWxH) and takes ${count(total, 'block')}.${status}`,
      runs: typesRunBy(topic.mainItem).map((type) => ({
        ...linkToType(type),
        name: count(recipeCounts.get(type.id) ?? 0, `${type.name} recipe`),
      })),
      sections: [
        {
          title: 'Blocks needed',
          ...(variations.length && { note: 'Smallest build' }),
          columns: ['', 'Amount', 'Block'],
          rows: [
            ...blocks.map((block) => row(block)),
            // The game shows the lowest tier. Others fit as well.
            ...placedHatches.map((hatch) => row(hatch, commonName(hatch.name))),
          ],
          extras,
        },
        ...rest,
      ],
      showcase,
    };
  }

  function goodsPage(topic: Topic): Content {
    const making = byId(topic.items, links.makes);
    const sources = topic.group === 'materials' ? sourcesOf(topic, making).length : 0;
    const usedBy = recipesWith(topic).length;
    const namesakes = topics.filter((other) => other !== topic && other.name === topic.name);
    const made = sources || making.length;
    const said = [
      ...(made ? [`can be made with ${count(made, 'recipe')}`] : []),
      ...(usedBy
        ? [`is used in ${made ? count(usedBy, 'other', 'others') : count(usedBy, 'recipe')}`]
        : []),
    ].join(' and ');
    return {
      heading: `${topic.name} recipes and uses`,
      title: `${topic.name}${namesakes.length ? ` (${KINDS[topic.group].toLowerCase()})` : ''} in GTNH ${gtnhVersion}: recipes and uses`,
      summary: `${topic.name} ${said} in ${version}.`,
      sections: [
        ...makingSections(topic),
        usesSection(topic),
        topic.group === 'components' ? itemsSection(topic) : formsSection(topic),
      ].filter((section) => section !== undefined),
    };
  }

  /** Hidden captions link each other topic once. Items without a page stay names. */
  function linkOnce(sections: readonly TopicSection[]) {
    const linked = new Set<string>();
    const once = ({ name, href }: TopicLink): TopicLink => {
      if (!href || href.startsWith('./') || linked.has(href)) return { name };
      linked.add(href);
      return { name, href };
    };
    const all = (list: readonly TopicIngredient[]) =>
      list.map((ingredient) => ({ ...ingredient, goods: once(ingredient.goods) }));
    return sections.map((section) =>
      'panels' in section
        ? {
            ...section,
            more: section.more.map((panel) => ({
              ...panel,
              machine: once(panel.machine),
              inputs: all(panel.inputs),
              outputs: all(panel.outputs),
            })),
          }
        : section,
    );
  }

  return (topic: Topic): TopicPage => {
    current = topic;
    const { title, heading, summary, runs, showcase, sections, tab, view } =
      topic.group === 'machines'
        ? machinePage(topic)
        : topic.group === 'multiblocks'
          ? multiblockPage(topic)
          : goodsPage(topic);
    const address = new URLSearchParams({
      version: data.datasetId,
      item: topic.mainItem,
      view: view ?? 'recipes',
      ...(tab && { special: tab }),
    });
    const structure = structureOf.get(topic.mainItem);
    return {
      topic,
      path: pathOf(topic),
      title,
      address: `./?${address}`,
      ...(structure && {
        structure: {
          controller: structure.mainItem,
          picture: `${pathOf(structure)}${PICTURE.name}`,
        },
      }),
      content: {
        heading,
        summary,
        ...(runs?.length && { runs }),
        ...(structure && {
          picture: {
            src: `${pathOf(structure)}${PICTURE.name}`,
            width: PICTURE.width,
            height: PICTURE.height,
            alt: `The finished ${structure.name} multiblock`,
            view: view ?? 'recipes',
          },
        }),
        ...(showcase && { showcase }),
        sections: linkOnce(sections),
        related: relatedTo(topic, [runs, showcase, sections]),
      },
    };
  };
}
