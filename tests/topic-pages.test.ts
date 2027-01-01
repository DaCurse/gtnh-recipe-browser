import { NeiHandlerRegistry } from '../src/lib/recipes/neiHandlerRegistry';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type {
  PackedGoodsDetail,
  PackedRecipe,
  PackedRecipeType,
} from '../src/lib/dataset/datasetSchema';
import type { Component, Structure } from '../src/lib/multiblocks/structure';
import {
  isDeprecated,
  readPublishedDataset,
  type TopicDataset,
} from '../tools/topic-pages/dataset';
import { materialForm } from '../tools/topic-pages/forms';
import {
  formatSlugs,
  matchSlugs,
  parseSlugs,
  slugify,
  slugPath,
  updateSlugs,
} from '../tools/topic-pages/slugs';
import {
  forwardToItem,
  forwardToList,
  glossary,
  goneTopic,
  groupList,
  sitemap,
} from '../tools/topic-pages/lists';
import { pageProblems } from '../tools/topic-pages/verify';
import { renderListPage } from '../tools/topic-pages/render';
import { pageBuilder, SHAPERS, type TopicPage } from '../tools/topic-pages/pages';
import {
  roundStyle,
  shareSlotDrawings,
  SLOT_DRAWINGS,
  trimPositions,
} from '../tools/topic-pages/trim';
import { recipeTypeCrafters } from '../src/lib/recipes/recipePresentation';
import { curationReport, curationTable } from '../tools/topic-pages/report';
import { chooseTopics, commonName, linkRecipes, type Topic } from '../tools/topic-pages/topics';

describe('names', () => {
  it('tells material and form from an ore dictionary name', () => {
    expect(materialForm('o:ingotTungstenSteel')).toEqual({
      form: 'ingot',
      material: 'TungstenSteel',
    });
    expect(materialForm('o:ingotHotTungstenSteel')).toEqual({
      form: 'ingotHot',
      material: 'TungstenSteel',
    });
    expect(materialForm('o:cellMoltenIron')).toEqual({ form: 'cellMolten', material: 'Iron' });
    expect(materialForm('o:ingotAnyIron')).toBeUndefined();
    expect(materialForm('o:circuitBasic')).toBeUndefined();
    expect(materialForm('o:dustbin')).toBeUndefined();
  });

  it('leaves tiers and colors out of a common name', () => {
    expect(commonName('Electric Motor (LV)')).toBe('Electric Motor');
    expect(commonName('Ultra Low Voltage Fluid Tank')).toBe('Fluid Tank');
    expect(commonName('Fusion Coil Mk-II')).toBe('Fusion Coil');
    expect(commonName('Light Blue Terracotta')).toBe('Terracotta');
    expect(commonName('Tier 3 Rocket')).toBe('Rocket');
    expect(commonName('Redstone')).toBe('Redstone');
  });

  it('makes addresses of plain letters', () => {
    expect(slugify('Coke Oven (Railcraft)')).toBe('coke-oven-railcraft');
    expect(slugify("Gaia's Té")).toBe('gaias-te');
    expect(() => slugify('§')).toThrow('no letters');
  });
});

const CRAFTING = 'recipeType:minecraft:Crafting';
const ASSEMBLER = 'recipeType:gregtech:Assembler';
const MACERATOR = 'recipeType:gregtech:Macerator';
const GRID = Object.fromEntries(
  ['itemInputs', 'fluidInputs', 'itemOutputs', 'fluidOutputs'].map((side) => [
    side,
    { columns: 3, rows: 3 },
  ]),
);

/** Different things that motors are for. */
const PARTS = [...'ABCDEFGHIJKLMNOP'].map((letter) => `Part${letter}`);

function dataset(): TopicDataset {
  const names = new Map<string, string>();
  const details = new Map<string, PackedGoodsDetail>();
  const groups = new Map<string, { id: string; itemIds: string[] }>();
  const recipes: PackedRecipe[] = [];
  const add = (id: string, name: string, dictionaries: string[] = [], fluidId?: string) => {
    names.set(id, name);
    for (const dictionary of dictionaries) {
      const group = groups.get(dictionary) ?? { id: dictionary, itemIds: [] };
      groups.set(dictionary, group);
      group.itemIds.push(id);
    }
    details.set(id, {
      id,
      oreDictionaryIds: dictionaries,
      container: fluidId ? { fluidId } : null,
    } as PackedGoodsDetail);
  };
  const kindOf = (id: string) =>
    id.startsWith('f:') ? 'fluid' : id.startsWith('o:') ? 'oreDict' : 'item';
  const make = (recipeTypeId: string, inputs: string[], outputs: string[], times = 1) => {
    for (let count = 0; count < times; count++)
      recipes.push({
        recipeTypeId,
        gt: null,
        inputs: inputs.map((goodsId) => ({ goodsId, kind: kindOf(goodsId) })),
        outputs: outputs.map((goodsId) => ({ goodsId, kind: kindOf(goodsId) })),
      } as unknown as PackedRecipe);
  };

  add('i:gt:meta:1', 'Steel Ingot', ['o:ingotSteel']);
  add('i:gt:meta:2', 'Steel Dust', ['o:dustSteel']);
  add('i:gt:meta:3', 'Steel Plate', ['o:plateSteel']);
  add('i:gt:meta:4', 'Molten Steel Cell', ['o:cellMoltenSteel'], 'f:steel');
  add('f:steel', 'Molten Steel');
  add('i:gt:meta:5', 'Benzene Cell', ['o:cellBenzene'], 'f:benzene');
  add('f:benzene', 'Benzene');
  add('i:gt:meta:6', 'Lead Ingot', ['o:ingotLead']);
  add('i:gt:meta:7', 'Lead Dust', ['o:dustLead']);
  add('i:gt:meta:8', 'Lead Plate', ['o:plateLead']);
  add('i:gt:motor:1', 'Electric Motor (LV)');
  add('i:gt:motor:2', 'Electric Motor (MV)');
  add('i:gt:rare:0', 'Rare Thing');
  add('i:gt:quest:0', 'Quest Thing');
  add('i:gt:casing:0', 'Heat Proof Casing');
  add('i:gt:machine:1', 'Basic Assembler');
  for (const [index, part] of PARTS.entries()) add(`i:gt:part:${index}`, part);
  for (let wood = 0; wood < 60; wood++)
    add(`i:wood:planks:${wood}`, `W${wood}x Planks`, ['o:plankWood']);

  make(ASSEMBLER, ['i:gt:meta:2'], ['i:gt:meta:1']);
  make(ASSEMBLER, ['i:gt:meta:1'], ['f:benzene']);
  make(MACERATOR, ['i:gt:meta:6'], ['i:gt:meta:7']);
  make(CRAFTING, ['i:gt:meta:3'], ['i:gt:motor:1', 'i:gt:motor:2', 'i:gt:rare:0']);
  make(CRAFTING, ['i:gt:meta:3'], ['i:gt:quest:0', 'i:gt:casing:0', 'i:wood:planks:0']);
  for (const index of PARTS.keys())
    make(ASSEMBLER, [`i:gt:motor:${1 + (index % 2)}`, 'i:wood:planks:0'], [`i:gt:part:${index}`]);
  make(ASSEMBLER, ['i:gt:rare:0'], ['i:gt:meta:3'], 60);
  make(ASSEMBLER, ['i:wood:planks:0'], ['i:gt:meta:3'], 20);

  const type = (id: string, name: string, crafter?: string) =>
    ({
      id,
      name,
      dimensions: GRID,
      multiblocks: [],
      singleblocks: crafter ? [{ id: crafter, name: names.get(crafter) }] : [],
      defaultCrafter: crafter ? { id: crafter, name: names.get(crafter) } : null,
    }) as unknown as PackedRecipeType;
  const multiblock = (name: string, controller: string, blocks: Array<Partial<Component>>) => ({
    name,
    controller,
    handler: 'handler',
    structure: {
      defaults: () => [],
      cells: () => new Uint16Array(),
      components: () => [{ goods: controller, group: 'controller' }, ...blocks],
    } as unknown as Structure,
  });
  const casing = { goods: 'i:gt:casing:0', group: 'block' } as const;
  return {
    datasetId: 'test',
    gtnhVersion: '1.0',
    searchable: 0,
    names,
    details,
    groups,
    recipes,
    recipeShards: [{ id: 'recipes', first: 0 }],
    entries: new Map(),
    handlers: new NeiHandlerRegistry([]),
    recipeTypes: [
      type(CRAFTING, 'Crafting'),
      type(ASSEMBLER, 'Assembler', 'i:gt:machine:1'),
      type(MACERATOR, 'Macerator'),
    ],
    deprecated: new Set(),
    multiblocks: [
      multiblock('Low Voltage Pump', 'i:gt:pump:1', [casing]),
      multiblock('Highly Ultimate Voltage Pump', 'i:gt:pump:2', [casing]),
      multiblock('Coke Oven', 'i:gt:oven:0', [casing]),
      multiblock('Coke Oven Brick', 'i:Railcraft:brick:7', [
        { goods: 'i:Railcraft:brick:7', group: 'block' },
      ]),
      multiblock('Fusion Computer Mk-I', 'i:gt:fusion:1', []),
      multiblock('Fusion Computer Mk-II', 'i:gt:fusion:2', []),
    ],
    quests: [
      { asks: new Set(['i:gt:quest:0']), about: 'i:gt:quest:0' },
      { asks: new Set(['i:gt:quest:0']) },
      { asks: new Set(PARTS.map((_, index) => `i:gt:part:${index}`)) },
    ],
  };
}

/** The first recipe that a page shows. */
function leadRecipe(data: TopicDataset, { content }: TopicPage): PackedRecipe | undefined {
  const section = content.showcase ?? content.sections.find((found) => 'panels' in found);
  const [panel] = section && 'panels' in section ? section.panels : [];
  return panel && data.recipes[panel.recipe];
}
const makes = (recipe: PackedRecipe | undefined, id: string) =>
  !!recipe?.outputs.some(({ goodsId }) => goodsId === id);

describe('a page about one of several models', () => {
  const OLD = 'i:gt:mill:1';
  const NEW = 'i:gt:mill:2';
  const RETIRED = 'i:gt:press:1';
  const MILLING = 'recipeType:gregtech:Milling';

  /** The old model has the lower ID, so it comes first in the dataset. */
  function build() {
    const base = dataset();
    const names = new Map([
      ...base.names,
      [OLD, 'Mill'],
      [NEW, 'Mill'],
      [RETIRED, 'Press'],
      ['i:gt:pump:1', 'Low Voltage Pump'],
      ['i:gt:pump:2', 'Medium Voltage Pump'],
      ['i:gt:pump:3', 'High Voltage Pump'],
      ['i:old:gadget:0', 'Gadget'],
      ['i:gt:gadget:0', 'Gadget'],
    ]);
    const recipe = (recipeTypeId: string, from: string, to: string) =>
      ({
        recipeTypeId,
        gt: null,
        inputs: [{ goodsId: from, kind: 'item', amount: 1 }],
        outputs: [{ goodsId: to, kind: 'item', amount: 1 }],
      }) as unknown as PackedRecipe;
    const structure = (controller: string, casings: number) =>
      ({
        data: { controls: [], hints: [] },
        defaults: () => [],
        cells: () => new Uint16Array(),
        bounds: () => ({ min: [0, 0, 0], max: [2, casings - 1, 2] }),
        accepts: () => new Uint16Array(),
        components: () => [
          { goods: controller, name: names.get(controller), group: 'controller', amount: 1 },
          { goods: 'i:gt:casing:0', name: 'Casing', group: 'block', amount: casings },
        ],
      }) as unknown as Structure;
    const multiblock = (controller: string, casings: number) => ({
      name: names.get(controller)!,
      controller,
      handler: `handler.${controller}`,
      structure: structure(controller, casings),
    });
    const crafter = { id: NEW, name: 'Mill' };
    const data: TopicDataset = {
      ...base,
      names,
      deprecated: new Set([OLD, RETIRED, 'i:old:gadget:0']),
      quests: Array.from({ length: 3 }, () => ({ asks: new Set(['i:gt:gadget:0']) })),
      recipes: [
        ...base.recipes,
        // Conversions come first, also in the game.
        recipe(CRAFTING, OLD, NEW),
        recipe(CRAFTING, 'i:gt:machine:1', NEW),
        recipe(CRAFTING, RETIRED, NEW),
        recipe(CRAFTING, 'i:gt:meta:3', 'i:gt:pump:2'),
        recipe(CRAFTING, 'i:gt:meta:3', 'i:gt:pump:3'),
        recipe(CRAFTING, 'i:old:gadget:0', 'i:gt:gadget:0'),
        ...Array.from({ length: 20 }, () => recipe(MILLING, 'i:gt:gadget:0', 'i:gt:meta:2')),
      ],
      recipeTypes: [
        ...base.recipeTypes,
        {
          id: MILLING,
          name: 'Milling',
          dimensions: GRID,
          singleblocks: [],
          multiblocks: [crafter],
          defaultCrafter: crafter,
        } as unknown as PackedRecipeType,
      ],
      multiblocks: [
        multiblock(OLD, 3),
        multiblock(NEW, 5),
        multiblock(RETIRED, 4),
        multiblock('i:gt:pump:1', 1),
        multiblock('i:gt:pump:2', 2),
        multiblock('i:gt:pump:3', 6),
      ],
    };
    const links = linkRecipes(data);
    const { topics } = chooseTopics(data, links);
    const slugs = matchSlugs(topics, updateSlugs(topics, '1.0').entries);
    const pages = topics.map(pageBuilder(data, links, topics, slugs));
    return { data, page: (path: string) => pages.find((page) => page.path === `${path}/`)! };
  }
  const { data, page } = build();

  it('knows what is deprecated from its tooltip', () => {
    expect(isDeprecated('Machine Type: Mill\nDEPRECATED - Controller will be removed!')).toBe(true);
    expect(isDeprecated('[deprecated]')).toBe(true);
    expect(isDeprecated('This item is deprecated, place it in the crafting grid')).toBe(true);
    expect(isDeprecated('Replaces the deprecated Mill')).toBe(false);
    expect(isDeprecated(null)).toBe(false);
  });

  it('has the structure, recipe, recipe types and app address of the current model', () => {
    const mill = page('multiblocks/mill');
    expect(mill.topic.mainItem).toBe(NEW);
    expect(mill.structure!.controller).toBe(NEW);
    expect(mill.content.summary).toContain('is 3x3x5 (LxWxH) and takes 6 blocks.');
    expect(JSON.stringify(mill.content.sections[0])).toContain('"amount":"5"');
    expect(leadRecipe(data, mill)!.inputs[0]!.goodsId).toBe('i:gt:machine:1');
    expect(mill.content.runs).toMatchObject([{ name: '20 Milling recipes' }]);
    const address = new URLSearchParams(mill.address.slice(3));
    expect(address.get('item')).toBe(NEW);
    expect(address.get('special')).toBe(`nei-handler.${NEW}`);
  });

  it('keeps the old model, with its ID and how to trade it in', () => {
    const mill = page('multiblocks/mill');
    expect(mill.topic.items).toEqual([NEW, OLD]);
    expect(mill.topic.identity).toEqual([OLD, NEW]);
    const controllers = mill.content.sections.find(({ title }) => title === 'All controllers')!;
    const rows = controllers.extras!.flatMap((extra) => extra.rows);
    expect(rows.map(([name]) => name!.links![0]!.name)).toEqual(['Mill', 'Mill (deprecated)']);
    expect(JSON.stringify(controllers)).toContain('"name":"Mill"');
  });

  it('says what replaces a multiblock that is only deprecated', () => {
    const press = page('multiblocks/press');
    expect(press.topic.mainItem).toBe(RETIRED);
    expect(press.content.summary).toMatch(/ It is deprecated, and Mill replaces it\.$/);
    expect(press.content.showcase).toBeUndefined();
  });

  it('shows the same structure on the page of what it runs', () => {
    const milling = page('machines/milling');
    expect(milling.topic.mainItem).toBe(NEW);
    expect(milling.structure).toEqual(page('multiblocks/mill').structure);
  });

  it('keeps tiers together, from the lowest that can be made', () => {
    const pump = page('multiblocks/pump');
    expect(pump.topic.items).toEqual(['i:gt:pump:1', 'i:gt:pump:2', 'i:gt:pump:3']);
    expect(pump.topic.mainItem).toBe('i:gt:pump:2');
    expect(pump.structure!.controller).toBe('i:gt:pump:2');
    expect(pump.content.summary).toContain('is 3x3x2 ');
    expect(makes(leadRecipe(data, pump), 'i:gt:pump:2')).toBe(true);
  });

  it('leads with the current one of components with the same name', () => {
    const gadget = page('components/gadget');
    expect(gadget.topic.items).toEqual(['i:gt:gadget:0', 'i:old:gadget:0']);
    expect(gadget.topic.mainItem).toBe('i:gt:gadget:0');
  });
});

describe('topic rules', () => {
  const data = dataset();
  const { topics } = chooseTopics(data, linkRecipes(data));
  const named = (group: Topic['group']) =>
    topics.filter((topic) => topic.group === group).map(({ name }) => name);

  it('groups the forms of a material that something makes', () => {
    expect(named('materials')).toEqual(['Steel']);
    expect(topics[0]).toMatchObject({ mainItem: 'i:gt:meta:1' });
    expect(topics[0]!.items).toContain('f:steel');
  });

  it('puts the cell of a chemical on its page', () => {
    expect(named('chemicals')).toEqual(['Benzene']);
    expect(topics.find(({ name }) => name === 'Benzene')!.items).toEqual([
      'f:benzene',
      'i:gt:meta:5',
    ]);
  });

  it('lists machines with enough recipes', () => {
    expect(named('machines')).toEqual(['Assembler']);
  });

  it('merges voltage tiers and names structures of one block by what they build', () => {
    expect(named('multiblocks')).toEqual([
      'Pump',
      'Coke Oven',
      'Coke Oven (Railcraft)',
      'Fusion Computer Mk-I',
      'Fusion Computer Mk-II',
    ]);
  });

  it('takes components that recipes, quests or multiblocks need, but no interchangeable ones', () => {
    expect(named('components')).toEqual(['Electric Motor', 'Quest Thing', 'Heat Proof Casing']);
  });

  it('follow the exceptions, and fail for those that do nothing', () => {
    const find = (skip: string[], add: string[] = []) =>
      chooseTopics(data, linkRecipes(data), [], { skip, add }).topics.map(({ name }) => name);
    expect(find(['components/Quest Thing'])).not.toContain('Quest Thing');
    expect(find(['components/Quest Thing'])).toHaveLength(topics.length - 1);
    expect(() => find(['machines/Quest Thing'])).toThrow('machines/Quest Thing');
    expect(() => find([], ['i:gt:nothing:0'])).toThrow('i:gt:nothing:0');
  });
});

describe('relevance', () => {
  /** The test version with changes, and what is said about `Rare Thing`. */
  function rare(change: Partial<TopicDataset> = {}, wasPublished = false) {
    const data = { ...dataset(), ...change };
    const entry = {
      group: 'components' as const,
      slug: 'rare-thing',
      name: 'Rare Thing',
      identity: ['i:gt:rare:0'],
    };
    const { topics, leftOut } = chooseTopics(
      data,
      linkRecipes(data),
      wasPublished ? [entry] : [{ ...entry, lastVersion: '0.9' }],
    );
    const isRare = ({ name }: { name: string }) => name === 'Rare Thing';
    const topic = topics.find(isRare);
    return { reason: topic?.reason, ...(topic ?? leftOut.find(isRare))!.relevance };
  }
  const asks = (...ids: string[]) => ({ asks: new Set(ids) });
  const { quests, multiblocks, names, recipes } = dataset();
  const uses = (product: string, times = 1): PackedRecipe[] =>
    Array.from({ length: times }, () => ({
      ...recipes.at(-1)!,
      inputs: [{ goodsId: 'i:gt:rare:0', kind: 'item' }] as PackedRecipe['inputs'],
      outputs: [{ goodsId: product, kind: 'item' }] as PackedRecipe['outputs'],
    }));

  it('counts kinds of products, not recipes for one kind', () => {
    expect(rare()).toMatchObject({ reason: undefined, kinds: 1, recipes: 60 });
    const useful = PARTS.slice(0, 10).flatMap((_, index) => uses(`i:gt:part:${index}`));
    expect(rare({ recipes: [...recipes, ...useful] })).toMatchObject({
      reason: 'relevant',
      kinds: 11,
    });
  });

  it('counts products that nothing needs together, and leaves out blocks for building', () => {
    const products = Array.from({ length: 40 }, (_, index) => `i:deco:block:${index}`);
    const change = (mod: string) => {
      const ids = products.map((id) => id.replace('deco', mod));
      return {
        names: new Map([...names, ...ids.map((id, index) => [id, `Block${index}x`] as const)]),
        recipes: [...recipes, ...ids.flatMap((id) => uses(id))],
      };
    };
    expect(rare(change('deco')).products).toBeCloseTo(rare().products + Math.log2(41));
    expect(rare(change('Ztones')).products).toBe(rare().products);
  });

  it('adds up signals that are too weak alone', () => {
    const asked = { quests: [...quests, asks('i:gt:rare:0')] };
    const casing = multiblocks[0]!;
    const built = {
      multiblocks: multiblocks.map((multiblock) =>
        multiblock === casing
          ? {
              ...casing,
              structure: {
                defaults: () => [],
                cells: () => new Uint16Array(),
                components: () => [{ goods: 'i:gt:rare:0', group: 'block' }],
              } as unknown as Structure,
            }
          : multiblock,
      ),
    };
    expect(rare(asked).reason).toBeUndefined();
    expect(rare(built).reason).toBeUndefined();
    expect(rare({ ...asked, ...built })).toMatchObject({ reason: 'relevant', quests: 1 });
  });

  it('counts a quest once for all variants, and a main quest about it twice', () => {
    const topicOf = (change: Partial<TopicDataset>) => {
      const data = { ...dataset(), ...change };
      return chooseTopics(data, linkRecipes(data)).topics.find(
        ({ name }) => name === 'Electric Motor',
      )!.relevance;
    };
    const quest = asks('i:gt:motor:1', 'i:gt:motor:2');
    const once = topicOf({ quests: [...quests, quest] });
    expect(once).toMatchObject({ quests: 1, mainQuests: 0 });
    const main = topicOf({ quests: [...quests, { ...quest, about: 'i:gt:motor:2' }] });
    expect(main.score - once.score).toBeCloseTo(1 / 3);
  });

  it('counts an old model and its replacement as one multiblock', () => {
    const data = dataset();
    const { topics } = chooseTopics(data, linkRecipes(data));
    // It is in both pumps and in the Coke Oven.
    expect(topics.find(({ name }) => name === 'Heat Proof Casing')!.relevance.multiblocks).toBe(2);
  });

  it('keeps a page that is there, but brings back none', () => {
    const asked = { quests: [...quests, asks('i:gt:rare:0')] };
    expect(rare(asked, true).reason).toBe('kept');
    expect(rare(asked).reason).toBeUndefined();
    // Nothing needs what these recipes make.
    expect(
      rare(
        { recipes: recipes.filter((recipe) => recipe.inputs[0]!.goodsId !== 'i:gt:rare:0') },
        true,
      ).reason,
    ).toBeUndefined();
  });
});

describe('the report', () => {
  const data = dataset();
  const { topics, leftOut } = chooseTopics(data, linkRecipes(data));
  const { entries } = updateSlugs(topics, '1.0');
  const removed = {
    group: 'components' as const,
    slug: 'rare-thing',
    name: 'Rare Thing',
    identity: ['i:gt:rare:0'],
  };
  const before = [...entries.filter(({ slug }) => slug !== 'steel'), removed];
  const sizes = new Map(entries.map((entry) => [`${slugPath(entry)}/`, 1024 * 1024]));
  const report = curationReport({ gtnhVersion: '1.0', topics, leftOut, entries, before, sizes });
  const section = (title: string) => report.split(`\n## ${title}`)[1]!.split('\n## ')[0]!;

  it('names new and removed topics with their signals', () => {
    expect(section('New (1)')).toContain('materials/steel');
    expect(section('Gone (1)')).toContain(
      '| components/rare-thing | 0.40 | 1 kind of product in 60 recipes |',
    );
  });

  it('shows the limits, the largest pages and what is close to them', () => {
    expect(section('Budget')).toContain(`| Size | ${topics.length}.0 MB | 200.0 MB |`);
    expect(section('Largest pages')).toContain('| components/electric-motor/ | 1024 KB |');
    expect(section('Weakest with a page')).toContain('components/Quest Thing');
    expect(section('Strongest without a page')).toContain('components/Rare Thing');
  });

  it('is the same every time, and has all candidates in the table', () => {
    const again = curationReport({ gtnhVersion: '1.0', topics, leftOut, entries, before, sizes });
    expect(again).toBe(report);
    expect(curationTable({ topics, leftOut }).trimEnd().split('\n')).toHaveLength(
      1 + topics.length + leftOut.length,
    );
  });
});

describe('addresses', () => {
  const topic = (name: string, ...identity: string[]) =>
    ({ group: 'components', name, identity }) as const;
  const first = updateSlugs([topic('Motor', 'a', 'b'), topic('Pump', 'c')], '1.0');
  const paths = (file: typeof first) => file.entries.map(slugPath);

  it('stay when a topic gets a new name', () => {
    const next = updateSlugs([topic('Pump', 'c'), topic('Engine', 'b')], '2.0', first);
    expect(paths(next)).toEqual(['components/pump', 'components/motor']);
  });

  it('stay listed with the last version of a topic', () => {
    const gone = updateSlugs([topic('Pump', 'c')], '2.0', first);
    expect(gone.entries[1]).toMatchObject({ slug: 'motor', lastVersion: '1.0' });
    const later = updateSlugs([topic('Pump', 'c')], '3.0', gone);
    expect(later.entries[1]).toMatchObject({ lastVersion: '1.0' });
    const back = updateSlugs([topic('Pump', 'c'), topic('Motor', 'x')], '4.0', later);
    expect(back.entries).toEqual([
      { group: 'components', slug: 'pump', name: 'Pump', identity: ['c'] },
      { group: 'components', slug: 'motor', name: 'Motor', identity: ['x'] },
    ]);
  });

  it('belong to one topic only', () => {
    expect(() => updateSlugs([topic('A b', 'a'), topic('A-B', 'b')], '1.0')).toThrow(
      '"A b" and "A-B" have the same address, components/a-b',
    );
  });

  it('are limited in number', () => {
    const many = Array.from({ length: 4001 }, (_, index) => topic(`T${index}`, `${index}`));
    expect(() => updateSlugs(many, '1.0')).toThrow('4001 topics');
  });

  it('survive the file, with spaces in IDs', () => {
    const file = updateSlugs([topic('A', 'i:mod:some item:0', 'b')], '1.0', first);
    expect(parseSlugs(formatSlugs(file))).toEqual({
      gtnhVersion: '1.0',
      entries: [...file.entries].sort((left, right) => (left.slug < right.slug ? -1 : 1)),
    });
  });
});

describe('lists', () => {
  const page = (name: string) => ({
    path: `components/${slugify(name)}/`,
    topic: { group: 'components', name } as Topic,
  });

  const version = { gtnhVersion: '1.0', searchable: 500 };

  it('have every topic of a group by letter', () => {
    const list = groupList('components', [page('Pump 10'), page('pump 2'), page('4 Ohm')], version);
    expect(list.path).toBe('glossary/components/');
    expect(list.content.searchable).toBe(500);
    expect(list.content.letters).toEqual([
      { letter: '0-9', topics: [{ name: '4 Ohm', href: 'components/4-ohm/' }] },
      {
        letter: 'P',
        topics: [
          { name: 'pump 2', href: 'components/pump-2/' },
          { name: 'Pump 10', href: 'components/pump-10/' },
        ],
      },
    ]);
    expect(groupList('machines', [page('Pump')], version).content.letters).toEqual([]);
  });

  it('start with a glossary that counts each group', () => {
    const { path, content } = glossary([page('Pump'), page('Motor')], version);
    expect(path).toBe('glossary/');
    expect(content.links).toHaveLength(5);
    expect(content.links!.at(-1)).toMatchObject({ href: 'glossary/components/' });
    expect(content.links!.at(-1)!.note).toMatch(/^2 components/);
    expect(forwardToList('components', 'https://a.b/')).toContain('url=../glossary/components/');
  });

  it('forward from a topic that is gone, or say which version had it last', () => {
    const entry = {
      group: 'components' as const,
      slug: 'motor',
      name: 'Motor & Co',
      lastVersion: '1.0',
      identity: ['gt.motor', 'i:gt:motor:1'],
    };
    const gone = goneTopic(entry);
    expect(gone).toMatchObject({ path: 'components/motor/', isGone: true });
    expect(gone.content.summary).toContain('1.0');
    expect(gone.content.links![0]!.href).toBe('./?page=items&search=Motor%20%26%20Co');
    // The first ID can be a recipe type, or an item that left the game.
    const forward = (...ids: string[]) =>
      forwardToItem(entry, { names: new Map(ids.map((id) => [id, 'Motor'])) });
    expect(forward('i:gt:motor:1')).toContain('content="0; url=../../?item=i:gt:motor:1"');
    expect(forward('i:gt:motor:1')).toMatch(/<title>Motor &#38; Co<.*noindex/s);
    expect(forward()).toBeUndefined();
  });

  it('work without a script, and have one only in a build that reports', () => {
    const index =
      '<script type="module" src="./assets/index-1.js"></script>' +
      '<link rel="modulepreload" href="./assets/shared-1.js"><link rel="stylesheet" href="./a.css">';
    const list = groupList('components', [page('Pump')], version);
    const silent = renderListPage(list, '<a href="components/pump/">Pump</a>', index);
    expect(silent).not.toMatch(/<script type="module"|\.js/);
    const reporting = renderListPage(list, '<p></p>', index, 'assets/glossary-1.js');
    expect(reporting.match(/[^"]*\.js/g)).toEqual(['./assets/glossary-1.js']);
    expect(silent).toContain('<a href="components/pump/">Pump</a>');
  });

  it('make the sitemap', () => {
    expect(sitemap('https://a.b/', ['', page('Pump')])).toContain(
      '<url><loc>https://a.b/</loc></url>\n<url><loc>https://a.b/components/pump/</loc></url>',
    );
  });
});

describe('the check of finished pages', () => {
  const html = (path: string, title: string, body = '<div class="topic-text"></div>') =>
    `<title>${title}</title><link rel="canonical" href="https://a.b/${path}" />${body}`;
  const problems = (...pages: Array<[path: string, html: string]>) =>
    pageProblems(
      pages.map(([path, text]) => ({ path, html: text })),
      'https://a.b/',
      (file) => ['index.html', 'machines/index.html', 'store/a.webp'].includes(file),
    );

  it('accepts links into the app and to other pages', () => {
    const body =
      '<div class="topic-text"><a href="./?item=i:a&amp;view=usages"></a><a href="machines/"></a>' +
      '<style>.i0{background-image:url(./store/a.webp)}</style><rect fill="url(#page-slot)"/></div>';
    expect(problems(['machines/a/', html('machines/a/', 'A', body)])).toEqual([]);
  });

  it('finds what is wrong', () => {
    const path = 'machines/a/';
    expect(problems([path, html(path, 'A', '')])).toEqual(['machines/a/ has no text']);
    expect(problems([path, html('machines/b/', 'A')])[0]).toContain('names another address');
    expect(problems([path, html(path, 'A')], ['machines/b/', html('machines/b/', 'A')])).toEqual([
      'machines/b/ has the title of machines/a/',
    ]);
    const broken =
      '<div class="topic-text"><a href="machines/c/"></a><i style="background:url(./store/b.webp)"></i></div>';
    expect(problems([path, html(path, 'A', broken)])).toEqual([
      'machines/a/ links to machines/c/, which is not there',
      'machines/a/ shows store/b.webp, which is not there',
    ]);
    const code =
      '<div class="topic-text"><i style="zoom: function(value) { return 1; }"></i></div>';
    expect(problems([path, html(path, 'A', code)])).toEqual(['machines/a/ has code in a style']);
  });
});

describe('the published version', () => {
  let data: TopicDataset;
  let topics: Topic[];
  const file = parseSlugs(
    readFileSync(new URL('../tools/topic-pages/slugs.tsv', import.meta.url), 'utf8'),
  );
  let pages: TopicPage[];
  let made: ReadonlyMap<string, unknown>;
  beforeAll(async () => {
    data = await readPublishedDataset('public');
    const links = linkRecipes(data);
    made = links.makes;
    topics = chooseTopics(data, links, file.entries).topics;
    pages = topics.map(pageBuilder(data, links, topics, matchSlugs(topics, file.entries)));
  }, 90_000);

  it('has an address for every topic. If not, run "npm run topics"', () => {
    const current = file.entries.filter(({ lastVersion }) => !lastVersion);
    const matches = matchSlugs(topics, current);
    expect(topics.filter((topic) => !matches.has(topic)).map(({ name }) => name)).toEqual([]);
    expect(current).toHaveLength(topics.length);
  });

  it('leaves out blocks that are only for building', () => {
    const mods = topics
      .filter(({ group }) => group === 'components')
      .map(({ mainItem }) => mainItem.split(':')[1]);
    // Boosters make machines faster.
    expect(mods.filter((mod) => mod === 'Ztones')).toHaveLength(1);
  });

  it('leads with the lowest tier of a component', () => {
    const lead = (name: string) =>
      data.names.get(
        topics.find((topic) => topic.group === 'components' && topic.name === name)!.mainItem,
      );
    expect(lead('Sensor')).toBe('Sensor (LV)');
    expect(lead('Conveyor Module')).toBe('Conveyor Module (LV)');
  });

  it('lists the IDs of topics as the rules give them. If not, run "npm run topics"', () => {
    expect(formatSlugs(updateSlugs(topics, data.gtnhVersion, file))).toBe(formatSlugs(file));
  });

  describe('shows one model on each page', () => {
    const inGroup = (group: Topic['group']) => pages.filter(({ topic }) => topic.group === group);

    it.each([
      ['mega-distillation-tower', '12738', '15516', '9x15x30'],
      ['mega-oil-cracker', '13367', '15569', '9x13x8'],
      ['industrial-centrifuge', '790', '15512', '5x5x5'],
    ])('%s is the current one', (slug, before, now, size) => {
      const id = (damage: string) => `i:gregtech:gt.blockmachines:${damage}`;
      const page = pages.find(({ path }) => path === `multiblocks/${slug}/`)!;
      expect(data.deprecated.has(id(before))).toBe(true);
      expect(page.topic.items).toEqual([id(now), id(before)]);
      expect(page.topic.mainItem).toBe(id(now));
      expect(page.structure!.controller).toBe(id(now));
      expect(page.content.summary).toContain(` is ${size} `);
      expect(new URLSearchParams(page.address.slice(3)).get('item')).toBe(id(now));
      expect(makes(leadRecipe(data, page), id(now))).toBe(true);
      expect(page.content.runs!.length).toBeGreaterThan(0);
    });

    it('leads with something deprecated only where there is nothing else', () => {
      const wrong = pages.filter(
        ({ topic }) =>
          data.deprecated.has(topic.mainItem) && topic.items.some((id) => !data.deprecated.has(id)),
      );
      expect(wrong.map(({ path }) => path)).toEqual([]);
    });

    it('has the picture, tab and recipe types of the item that the app opens', () => {
      for (const { path, topic, address, structure, content } of pages) {
        const query = new URLSearchParams(address.slice(3));
        expect(query.get('item'), path).toBe(topic.mainItem);
        if (structure) expect(structure.controller, path).toBe(topic.mainItem);
        if (topic.group !== 'multiblocks') continue;
        const main = data.multiblocks.find(({ controller }) => controller === topic.mainItem)!;
        expect(query.get('special'), path).toBe(`nei-${main.handler}`);
        const runs = data.recipeTypes.filter((type) =>
          recipeTypeCrafters(type).some(({ id }) => id === topic.mainItem),
        );
        expect(content.runs?.length ?? 0, path).toBe(runs.length);
      }
    });

    it('crafts the controller in the picture, and not from the one it replaces', () => {
      const wrong = inGroup('multiblocks').filter((page) => {
        const recipe = leadRecipe(data, page);
        const { mainItem } = page.topic;
        if (!recipe) return made.has(mainItem);
        const consumed = recipe.inputs.filter(({ amount }) => amount);
        const converts = consumed.length === 1 && data.deprecated.has(consumed[0]!.goodsId);
        return !makes(recipe, mainItem) || converts;
      });
      expect(wrong.map(({ path }) => path)).toEqual([]);
    });

    it('groups only tiers and old models of multiblocks', () => {
      for (const { path, topic } of inGroup('multiblocks')) {
        const current = topic.items.filter((id) => !data.deprecated.has(id));
        const names = current.map((id) => data.names.get(id));
        expect(new Set(names).size, path).toBe(names.length);
      }
    });

    it('makes the component that the app opens', () => {
      const wrong = inGroup('components').filter((page) => {
        const recipe = leadRecipe(data, page);
        return recipe && !makes(recipe, page.topic.mainItem);
      });
      // Its recipes are those of trees, which make wood first.
      expect(wrong.map(({ path }) => path)).toEqual(['components/apple/']);
      const lead = (path: string) => pages.find((page) => page.path === path)!.topic.mainItem;
      expect(lead('components/electric-motor/')).toBe('i:gregtech:gt.metaitem.01:32600');
      expect(lead('components/upgrade-frame/')).toBe('i:gregtech:gt.metaitem.03:32199');
    });
  });

  it('has the machines that shape materials', () => {
    const types = new Set(data.recipeTypes.map(({ id }) => id));
    expect(SHAPERS.filter((id) => !types.has(id))).toEqual([]);
  });

  it('writes the drawing of slots once', () => {
    const slot = (id: string, width: number) =>
      `<svg><defs><pattern id="${id}" width="18" height="18"><image href="./assets/machine-ui/slot-item.png" width="18"></image></pattern></defs><rect width="${width}" height="18" fill="url(#${id})"></rect></svg>`;
    expect(shareSlotDrawings(slot('a', 18) + slot('b', 54))).toBe(
      '<svg><rect width="18" height="18" fill="url(#page-slot-item)"></rect></svg>' +
        '<svg><rect width="54" height="18" fill="url(#page-slot-item)"></rect></svg>',
    );
    expect(SLOT_DRAWINGS).toContain('id="page-slot-item"');
    expect(roundStyle('background-position: 53.333333333333336% 100%')).toBe(
      'background-position: 53.3333% 100%',
    );
  });

  it('writes the slots of a machine as one drawing if there are no gaps', () => {
    const slot = (x: number, name = 'slot-item') =>
      `<image href="./assets/machine-ui/${name}.png" x="${x}" y="0" width="18" height="18"></image>`;
    const overlay =
      '<svg x="18" viewBox="1 2 18 18"><image href="./assets/machine-ui/atlas-1.png"></image></svg>';
    const surface = (width: number, content: string) =>
      `<svg class="slot-surface" viewBox="0 0 ${width} 18">${content}</svg><a>Iron</a>`;
    expect(shareSlotDrawings(surface(36, slot(0) + slot(18) + overlay))).toBe(
      surface(36, `<rect width="36" height="18" fill="url(#page-slot-item)"></rect>${overlay}`),
    );
    expect(shareSlotDrawings(surface(18, slot(0, 'slot-fluid')))).toContain('#page-slot-fluid');
    for (const spread of [surface(54, slot(0) + slot(36)), surface(36, slot(0) + slot(20))])
      expect(shareSlotDrawings(spread)).toBe(spread);
  });

  it('takes out positions that change nothing', () => {
    expect(
      trimPositions(
        '<i style="zoom: 1;"></i><i style="zoom: 1; left: 13.333333333333332px;"></i><svg viewBox="831 656 19 18.99999999999996"></svg><p>0.123456789</p>',
      ),
    ).toBe(
      '<i></i><i style="left: 13.3333px;"></i><svg viewBox="831 656 19 19"></svg><p>0.123456789</p>',
    );
  });

  it('identifies each topic by IDs of its own', () => {
    const all = topics.flatMap(({ group, identity }) => identity.map((id) => `${group}/${id}`));
    expect(new Set(all).size).toBe(all.length);
  });

  it('gives every topic a page of its own that links to others', () => {
    const paths = new Set(pages.map(({ path }) => path));
    expect(paths.size).toBe(topics.length);
    expect(new Set(pages.map(({ title }) => title)).size).toBe(topics.length);
    const linked = new Set<string>();
    for (const { path, content } of pages) {
      expect(content.sections.length, path).toBeGreaterThan(0);
      if (path.startsWith('multiblocks/'))
        expect(content.summary, path).toMatch(/ is \d+x\d+x\d+ \(LxWxH\) and /);
      const drawn = content.sections.flatMap((section) =>
        'panels' in section && section.title.startsWith('How to make') ? section.panels : [],
      );
      const recycles = drawn.map(
        ({ recipe }) => !!data.recipes[recipe]!.neiHandlerId?.endsWith('_recycling'),
      );
      expect(recycles[0] && recycles.includes(false), path).toBeFalsy();
      for (const section of content.sections)
        for (const table of [section, ...(section.extras ?? [])]) {
          if (!('rows' in table)) continue;
          const cells = table.rows.flat().reduce((sum, { span = 1 }) => sum + span, 0);
          expect(cells, `${path} ${table.title}`).toBe(table.rows.length * table.columns.length);
        }
      for (const [, href] of JSON.stringify(content).matchAll(/"href":"([^"]*)"/g))
        if (!href!.startsWith('./?item=')) linked.add(href!);
    }
    expect([...linked].filter((href) => !paths.has(href))).toEqual([]);
  }, 60_000);
});
