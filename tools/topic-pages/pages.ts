/** Fills in the pages of topics. */
import type { PackedRecipeType } from '../../src/lib/dataset/datasetSchema';
import {
  recipeTypeCrafters,
  recipeTypeMachineCapabilities,
} from '../../src/lib/recipes/recipePresentation';
import { voltageTierName } from '../../src/lib/recipes/recipeMetadata';
import type {
  TopicCell,
  TopicLink,
  TopicContent,
  TopicRecipeGroup,
  TopicSection,
} from '../../src/lib/topics/topicContent';
import type { TopicDataset } from './dataset';
import { compareForms, formLabel } from './forms';
import { recipeWriter } from './recipeText';
import { slugPath, type SlugEntry } from './slugs';
import { describeStructure } from './structureText';
import { commonName, type RecipeLinks, type Topic, type TopicGroup } from './topics';

const MOST_RECIPES = 40;
/** So that one machine with many recipes doesn't hide the others. */
const RECIPES_OF_ONE_MACHINE = 6;
/** Recipes that turn a material into another of its forms. */
const MOST_SHAPING = 16;
const MOST_PRODUCTS = 100;
const MOST_RELATED = 12;
const MOST_ROWS = 60;

export const KINDS: Record<TopicGroup, string> = {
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
const appHref = (id: string) => `./?item=${encodeURIComponent(id).replaceAll('%3A', ':')}`;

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

  const structureOf = new Map(
    topics
      .filter(({ group }) => group === 'multiblocks')
      .flatMap((topic) => topic.items.map((id) => [id, topic] as const)),
  );

  /** The topic of the page. It doesn't link to itself. */
  let current: Topic;
  const linkTo = (id: string): TopicLink => {
    const found = topicOf.get(id);
    const topic = found === current ? undefined : found;
    return { name: names.get(id)!, href: topic ? pathOf(topic) : appHref(id) };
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

  /** Recipes that start from other things, which are not made of this one themselves. */
  function sourcesOf(topic: Topic, making: readonly number[]): number[] {
    const asked = askedAs(topic.items);
    const madeOfIt = new Set<string>();
    for (const index of recipesWith(topic))
      for (const { goodsId } of recipes[index]!.outputs) madeOfIt.add(goodsId);
    const askedForThose = askedAs(madeOfIt);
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

  /** Panels in the order of their first recipe. */
  function byMachine(chosen: readonly number[], preferred?: ReadonlySet<string>) {
    const machines = new Map<string, TopicRecipeGroup>();
    for (const index of chosen) {
      const type = types.get(recipes[index]!.recipeTypeId)!;
      const group = machines.get(type.id) ?? { machine: linkToType(type), recipes: [] };
      machines.set(type.id, group);
      group.recipes.push(write(recipes[index]!, preferred));
    }
    return [...machines.values()];
  }

  function recipeSection(
    title: string,
    topic: Topic,
    all: readonly number[],
    picked: readonly number[],
  ): TopicSection {
    return {
      title,
      ...(picked.length < all.length && {
        note: `${picked.length} of ${count(all.length, 'recipe')}.`,
      }),
      machines: byMachine(picked, new Set(topic.items)),
    };
  }

  function makingSections(topic: Topic, title = 'How to make it'): TopicSection[] {
    const items = new Set(topic.items);
    const making = byId(topic.items, links.makes);
    const sources = topic.group === 'materials' ? sourcesOf(topic, making) : [];
    const rank = new Map(
      making.map((index) => {
        const { outputs, gt } = recipes[index]!;
        const product = outputs[0]!.goodsId;
        return [
          index,
          [
            Number(!items.has(product)),
            Number(!topic.identity.includes(product)),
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
    const shaping = byRank(making.filter((index) => !known.has(index)));
    // One recipe for each form, in the order of the table of forms.
    const shaped = [...topic.forms!]
      .sort(([left], [right]) => compareForms(left, right))
      .flatMap(([, ids]) => {
        const own = new Set(ids);
        return shaping.find((index) => own.has(recipes[index]!.outputs[0]!.goodsId)) ?? [];
      });
    const forms = [...new Set(shaped)].slice(0, MOST_SHAPING);
    return [
      recipeSection(title, topic, sources, pick(byRank(sources), MOST_RECIPES - forms.length)),
      ...(forms.length ? [recipeSection('How to shape it', topic, shaping, forms)] : []),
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
      title: 'What it’s used for',
      lists: listed.map(({ type, ids }) => ({
        title: linkToType(type),
        links: ids.slice(0, Math.max(1, share)).map(linkTo),
        left: Math.max(0, ids.length - Math.max(1, share)),
      })),
    };
  }

  const itemCell = (id: string): TopicCell[] => [
    { links: [{ name: names.get(id)!, href: appHref(id) }] },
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
    return rows.length > 1 ? { title: 'Forms', columns: ['Form', 'Name', 'ID'], rows } : undefined;
  }

  function itemsSection({ items }: Topic): TopicSection | undefined {
    if (items.length < 2) return undefined;
    return {
      title: 'All variants',
      ...(items.length > MOST_ROWS && { note: `${MOST_ROWS} of ${items.length}.` }),
      columns: ['Name', 'ID'],
      rows: items.slice(0, MOST_ROWS).map(itemCell),
    };
  }

  function relatedSection(topic: Topic, sections: readonly TopicSection[]): TopicSection[] {
    const shown = JSON.stringify(sections);
    const seen = new Map<Topic, number>();
    const related = [...byId(topic.items, links.makes), ...recipesWith(topic)];
    for (const index of related) {
      const found = new Set<Topic>();
      for (const { goodsId, amount } of [...recipes[index]!.inputs, ...recipes[index]!.outputs]) {
        // Tools and batteries say little about a recipe.
        const other = amount ? topicOf.get(goodsId) : undefined;
        if (other && other !== topic) found.add(other);
      }
      for (const other of found) seen.set(other, (seen.get(other) ?? 0) + 1);
    }
    const namesakes = topics.filter((other) => other !== topic && other.name === topic.name);
    const often = [...seen].sort(([, left], [, right]) => right - left).map(([other]) => other);
    const listed = [...new Set([...namesakes, ...often])]
      .filter((other) => !shown.includes(`"${pathOf(other)}"`))
      .slice(0, MOST_RELATED)
      .map((other) => ({
        ...linkToTopic(other),
        ...(other.name === topic.name && {
          name: `${other.name} (${KINDS[other.group].toLowerCase()})`,
        }),
      }));
    return listed.length ? [{ title: 'Related', lists: [{ links: listed }] }] : [];
  }

  /** The recipe types that any of the items run. */
  const typesRunBy = (items: ReadonlySet<string>) =>
    data.recipeTypes.filter((type) => recipeTypeCrafters(type).some(({ id }) => items.has(id)));
  const recipeCounts = new Map<string, number>();
  for (const { recipeTypeId } of recipes)
    recipeCounts.set(recipeTypeId, (recipeCounts.get(recipeTypeId) ?? 0) + 1);

  type Content = TopicContent & { title: string; view?: 'usages'; tab?: string };

  function machinePage(topic: Topic): Content {
    const [typeId] = topic.recipeTypes!;
    const type = types.get(typeId!)!;
    const crafters = recipeTypeCrafters(type).filter(({ id }) => names.has(id));
    const tiers = new Map(recipeTypeMachineCapabilities(type).map((c) => [c.id, c.maxVoltageTier]));
    const single = crafters.filter(({ role }) => role !== 'multiblock');
    const multi = crafters.filter(({ role }) => role === 'multiblock');
    const own = recipes.flatMap((recipe, index) => (recipe.recipeTypeId === typeId ? [index] : []));
    const products = new Map<string, number>();
    for (const index of own) {
      const product = recipes[index]!.outputs[0]?.goodsId;
      if (product && names.has(product) && !products.has(names.get(product)!))
        products.set(names.get(product)!, index);
    }
    const distinct = [...products.values()];
    // Fuels and the like make nothing.
    const chosen = (distinct.length ? distinct : own)
      .sort((left, right) => {
        const weight = (index: number) => uses(recipes[index]!.outputs[0]?.goodsId ?? '');
        return weight(right) - weight(left);
      })
      .slice(0, MOST_RECIPES);
    const runs = [
      ...(single.length ? [count(single.length, 'machine')] : []),
      ...(multi.length ? [count(multi.length, 'multiblock')] : []),
    ].join(' and ');
    const sections: TopicSection[] = [];
    if (crafters.length > 1 || multi.length)
      sections.push({
        title: 'What runs it',
        columns: ['Name', 'Up to', 'ID'],
        rows: crafters.map(({ id, role }) => {
          const tier = tiers.get(id);
          return [
            {
              links: [role === 'multiblock' ? linkTo(id) : { ...linkTo(id), href: appHref(id) }],
            },
            {
              text:
                role === 'multiblock'
                  ? 'Multiblock'
                  : tier === undefined
                    ? ''
                    : voltageTierName(tier),
            },
            { symbol: id.slice(2) },
          ];
        }),
      });
    sections.push({
      title: 'Recipes',
      ...(chosen.length < own.length && {
        note: `${chosen.length} of ${count(own.length, 'recipe')}, starting with the products that most other recipes need.`,
      }),
      machines: byMachine(chosen),
    });
    return {
      view: 'usages',
      title: `${topic.name} recipes in GTNH ${gtnhVersion}`,
      heading: `${topic.name} recipes`,
      summary: `${version} has ${count(own.length, 'recipe')} for the ${topic.name}. ${runs} can run ${own.length === 1 ? 'it' : 'them'}.`,
      sections,
    };
  }

  function multiblockPage(topic: Topic): Content {
    const own = data.multiblocks.filter(({ controller }) => topic.items.includes(controller));
    const main = own.find(({ controller }) => controller === topic.mainItem)!;
    const structure = describeStructure(main.structure);
    const { blocks, placedHatches, count: total, size, variations, hatches } = structure;
    const amounts = (components: typeof blocks) =>
      components.map(({ goods, name, amount }) => ({
        ...(names.has(goods) ? linkTo(goods) : { name }),
        name: `${amount.toLocaleString('en-US')} × ${names.get(goods) ?? name}`,
      }));
    const sections: TopicSection[] = [
      {
        title: 'Blocks needed',
        ...(variations.length && { note: 'For the smallest build.' }),
        columns: ['Amount', 'Block'],
        rows: [
          ...blocks.map(({ goods, name, amount }) => ({
            amount,
            link: names.has(goods) ? linkTo(goods) : { name },
          })),
          // The game shows the lowest tier. Others fit as well.
          ...placedHatches.map(({ goods, name, amount }) => ({
            amount,
            link: { ...(names.has(goods) && linkTo(goods)), name: commonName(name) },
          })),
        ].map(({ amount, link }) => [
          { amount: amount.toLocaleString('en-US') },
          { links: [link] },
        ]),
      },
    ];
    for (const { name, steady, values, left } of variations)
      if (steady)
        sections.push({
          title: `${name} ${steady.first} to ${steady.last}`,
          note: 'Every step adds:',
          lists: [{ links: amounts(steady.added) }],
        });
      else
        sections.push({
          title: name === 'Tier' ? 'Tiers and sizes' : `Choices: ${name.toLowerCase()}`,
          note: `What differs from the smallest build.${left ? ` ${left} more are in the app.` : ''}`,
          columns: [name, 'Blocks'],
          rows: values.map(({ value, changed }) => [
            { amount: String(value) },
            { links: amounts(changed) },
          ]),
        });
    if (hatches.length)
      sections.push({
        title: 'Hatches and buses',
        columns: ['Where', 'What fits'],
        rows: hatches.map(({ where, positions, fits }) => [
          { text: positions ? `${where}, ${count(positions, 'position')}` : 'See the 3D view' },
          { text: fits },
        ]),
      });
    const ran = typesRunBy(new Set(topic.items));
    if (ran.length)
      sections.push({
        title: 'What it runs',
        lists: [
          {
            links: ran.map((type) => ({
              ...linkToType(type),
              name: `${type.name} (${count(recipeCounts.get(type.id) ?? 0, 'recipe')})`,
            })),
          },
        ],
      });
    sections.push(
      ...makingSections(
        topic,
        own.length > 1 ? 'How to craft the controllers' : 'How to craft the controller',
      ),
    );
    const versions = own.length > 1 ? itemsSection(topic) : undefined;
    if (versions) sections.push({ ...versions, title: 'Controllers' });
    return {
      tab: `nei-${main.handler}`,
      heading: `${topic.name} multiblock`,
      title: `${topic.name} multiblock in GTNH ${gtnhVersion}: blocks, hatches and recipe`,
      summary: `A multiblock in ${version}. ${variations.length ? 'Its smallest build takes' : 'It takes'} ${count(total, 'block')} in a space of ${size[0]} × ${size[2]}, ${size[1]} high.`,
      sections,
    };
  }

  function goodsPage(topic: Topic): Content {
    const making = byId(topic.items, links.makes);
    const sources = topic.group === 'materials' ? sourcesOf(topic, making).length : 0;
    const usedBy = recipesWith(topic).length;
    const namesakes = topics.filter((other) => other !== topic && other.name === topic.name);
    const kind = {
      materials: `A material in ${version} with ${count(topic.forms?.size ?? 0, 'form')}.`,
      chemicals: `A fluid in ${version}.`,
      components: `${topic.items.length > 1 ? `An item in ${version} with ${topic.items.length} variants.` : `An item in ${version}.`}`,
    }[topic.group as 'materials' | 'chemicals' | 'components'];
    const made = sources
      ? `${count(sources, 'recipe makes', 'recipes make')} it from something else`
      : `${count(making.length, 'recipe makes', 'recipes make')} it`;
    return {
      heading: `${topic.name} recipes and uses`,
      title: `${topic.name}${namesakes.length ? ` (${KINDS[topic.group].toLowerCase()})` : ''} in GTNH ${gtnhVersion}: recipes and uses`,
      summary: `${kind} ${made}, and ${count(usedBy, 'recipe uses', 'recipes use')} it.`,
      sections: [
        ...makingSections(topic),
        usesSection(topic),
        topic.group === 'components' ? itemsSection(topic) : formsSection(topic),
      ].filter((section) => section !== undefined),
    };
  }

  return (topic: Topic): TopicPage => {
    current = topic;
    const { title, heading, summary, sections, tab, view } =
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
        ...(structure && {
          picture: {
            src: `${pathOf(structure)}${PICTURE.name}`,
            width: PICTURE.width,
            height: PICTURE.height,
            alt: `The finished ${structure.name} multiblock`,
            view: view ?? 'recipes',
          },
        }),
        sections: [...sections, ...relatedSection(topic, sections)],
      },
    };
  };
}
