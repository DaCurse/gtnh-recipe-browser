import { NeiHandlerRegistry } from '../src/lib/recipes/neiHandlerRegistry';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type {
  PackedGoodsDetail,
  PackedRecipe,
  PackedRecipeType,
} from '../src/lib/dataset/datasetSchema';
import type { Component, Structure } from '../src/lib/multiblocks/structure';
import { readPublishedDataset, type TopicDataset } from '../tools/topic-pages/dataset';
import { materialForm } from '../tools/topic-pages/forms';
import {
  formatSlugs,
  matchSlugs,
  parseSlugs,
  slugify,
  slugPath,
  updateSlugs,
} from '../tools/topic-pages/slugs';
import { forwardToList, glossary, goneTopic, groupList, sitemap } from '../tools/topic-pages/lists';
import { pageProblems } from '../tools/topic-pages/verify';
import { pageBuilder, SHAPERS } from '../tools/topic-pages/pages';
import { roundStyle, shareSlotDrawings, SLOT_DRAWINGS } from '../tools/topic-pages/trim';
import { commonName, findTopics, linkRecipes, type Topic } from '../tools/topic-pages/topics';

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
  for (let wood = 0; wood < 60; wood++)
    add(`i:wood:planks:${wood}`, `W${wood}x Planks`, ['o:plankWood']);

  make(ASSEMBLER, ['i:gt:meta:2'], ['i:gt:meta:1']);
  make(ASSEMBLER, ['i:gt:meta:1'], ['f:benzene']);
  make(MACERATOR, ['i:gt:meta:6'], ['i:gt:meta:7']);
  make(CRAFTING, ['i:gt:meta:3'], ['i:gt:motor:1', 'i:gt:motor:2', 'i:gt:rare:0']);
  make(CRAFTING, ['i:gt:meta:3'], ['i:gt:quest:0', 'i:gt:casing:0', 'i:wood:planks:0']);
  make(ASSEMBLER, ['i:gt:motor:1'], ['i:gt:meta:3'], 10);
  make(ASSEMBLER, ['i:gt:motor:2', 'i:wood:planks:0'], ['i:gt:meta:3'], 10);
  make(ASSEMBLER, ['i:gt:rare:0'], ['i:gt:meta:3'], 19);
  make(ASSEMBLER, ['i:wood:planks:0'], ['i:gt:meta:3'], 20);

  const type = (id: string, name: string, crafter?: string) =>
    ({
      id,
      name,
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
    multiblocks: [
      multiblock('Low Voltage Pump', 'i:gt:pump:1', [casing]),
      multiblock('Highly Ultimate Voltage Pump', 'i:gt:pump:2', [casing]),
      multiblock('Coke Oven', 'i:gt:oven:0', []),
      multiblock('Coke Oven Brick', 'i:Railcraft:brick:7', [
        { goods: 'i:Railcraft:brick:7', group: 'block' },
      ]),
      multiblock('Fusion Computer Mk-I', 'i:gt:fusion:1', []),
      multiblock('Fusion Computer Mk-II', 'i:gt:fusion:2', []),
    ],
    quests: new Map([['i:gt:quest:0', 3]]),
  };
}

describe('topic rules', () => {
  const topics = findTopics(dataset());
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
    const data = dataset();
    const find = (skip: string[], add: string[] = []) =>
      findTopics(data, linkRecipes(data), { skip, add }).map(({ name }) => name);
    expect(find(['components/Quest Thing'])).not.toContain('Quest Thing');
    expect(find(['components/Quest Thing'])).toHaveLength(topics.length - 1);
    expect(() => find(['machines/Quest Thing'])).toThrow('machines/Quest Thing');
    expect(() => find([], ['i:gt:nothing:0'])).toThrow('i:gt:nothing:0');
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

  it('say which version last had a topic', () => {
    const gone = goneTopic({
      group: 'components',
      slug: 'motor',
      name: 'Motor & Co',
      lastVersion: '1.0',
      identity: [],
    });
    expect(gone).toMatchObject({ path: 'components/motor/', isGone: true });
    expect(gone.content.summary).toContain('1.0');
    expect(gone.content.links![0]!.href).toBe('./?page=items&search=Motor%20%26%20Co');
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
  });
});

describe('the published version', () => {
  let data: TopicDataset;
  let topics: Topic[];
  const file = parseSlugs(
    readFileSync(new URL('../tools/topic-pages/slugs.tsv', import.meta.url), 'utf8'),
  );
  beforeAll(async () => {
    data = await readPublishedDataset('public');
    topics = findTopics(data);
  }, 60_000);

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

  it('identifies each topic by IDs of its own', () => {
    const all = topics.flatMap(({ group, identity }) => identity.map((id) => `${group}/${id}`));
    expect(new Set(all).size).toBe(all.length);
  });

  it('gives every topic a page of its own that links to others', () => {
    const build = pageBuilder(data, linkRecipes(data), topics, matchSlugs(topics, file.entries));
    const pages = topics.map(build);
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
