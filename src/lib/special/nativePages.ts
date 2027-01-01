import { vendingQuestId } from '../questbook/vending';
import { nativeSlotGoods, type NeiPage } from './neiPage';
import {
  gtDimensionDisplayGoodsId,
  gtDimensionDisplayOrder,
  humanizeGtOreName,
  humanizeSpecialName,
  specialCategory,
  toSpecialDrops,
  toSpecialGoods,
  toSpecialGoodsList,
  type SpecialCategory,
  type SpecialDrop,
  type SpecialGoods,
  type SpecialRecord,
  type SpecialResolver,
} from './specialData';

/*
 * Pages whose records carry game facts instead of a captured NEI page. Each
 * function places those facts where the handler draws them. The coordinates are
 * the ones BrowserNeiRegistryCapture recorded; tests/nei-layouts.test.ts
 * compares every page with that capture.
 */

type Payload = Record<string, unknown>;
type Slot = NeiPage['slots'][number];

const WIDTH = 166;
const SMALL_GLYPHS_PER_LINE = 38;

const isRecord = (value: unknown): value is Payload =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value : undefined;
const number = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** Captured stacks this pack holds. It leaves out blocks no recipe mentions, such as rare ores. */
const known = (value: unknown, resolve: SpecialResolver): string[] =>
  list(value)
    .map(String)
    .filter((id) => resolve(id));

const slot = (x: number, y: number, goods: SpecialGoods): Slot => ({
  x,
  y,
  goods,
  goodsIds: goods.alternatives ?? [goods.goodsId],
  amounts: goods.alternativeAmounts ?? [goods.amount ?? 1],
});

const row = (x: number, y: number, goods: readonly SpecialGoods[], columns = 9): Slot[] =>
  goods.map((item, index) =>
    slot(x + 18 * (index % columns), y + 18 * Math.floor(index / columns), item),
  );

const line = (x: number, y: number, label: string, value?: string | number) => ({
  text: label,
  x,
  y,
  value: value === undefined ? undefined : String(value),
});

/** Break a sentence the way NEI fits its small font into a 166px page. */
function paragraph(x: number, y: number, value: string): NeiPage['texts'] {
  const lines = [''];
  for (const word of value.split(/\s+/)) {
    const current = lines[lines.length - 1]!;
    if (current && current.length + word.length + 1 > SMALL_GLYPHS_PER_LINE) lines.push(word);
    else lines[lines.length - 1] = current ? `${current} ${word}` : word;
  }
  return lines.map((part, index) => ({
    text: part,
    x,
    y: y + 10 * index,
    small: true,
    muted: true,
  }));
}

const range = (minimum: unknown, maximum: unknown): string =>
  minimum === maximum ? String(minimum ?? '?') : `${minimum ?? '?'}-${maximum ?? '?'}`;

function dictionary(resolve: SpecialResolver, value: unknown): string | undefined {
  const name = text(value);
  if (!name) return undefined;
  const id = name.startsWith('o:') ? name : `o:${name}`;
  return resolve(id)?.kind === 'oreDict' ? id : undefined;
}

/** The first listed ore, cycling through its dictionary when the pack has one. */
function ore(resolve: SpecialResolver, ids: unknown, material: unknown): SpecialGoods | undefined {
  const [goods] = toSpecialGoodsList(ids);
  if (!goods) return undefined;
  const oreDictionaryId = dictionary(resolve, material && `ore${String(material)}`);
  return oreDictionaryId ? { ...goods, oreDictionaryId } : goods;
}

function name(resolve: SpecialResolver, goods: SpecialGoods): string {
  return resolve(goods.alternatives?.[0] ?? goods.goodsId)?.name ?? goods.label ?? goods.goodsId;
}

/** Planets in the plugin's order. The tooltip adds the vein's chance and other height there. */
function dimensions(payload: Payload, resolve: SpecialResolver, chances: boolean): SpecialGoods[] {
  const ids = isRecord(payload.dimensionGoodsIds) ? payload.dimensionGoodsIds : {};
  const chance = isRecord(payload.dimensionChance) ? payload.dimensionChance : {};
  const heights = isRecord(payload.dimensionHeights) ? payload.dimensionHeights : {};
  const usual = range(payload.minY, payload.maxY);
  return list(payload.dimensions)
    .flatMap((value) =>
      typeof value === 'string' || typeof value === 'number' ? [String(value)] : [],
    )
    .sort(
      (left, right) =>
        gtDimensionDisplayOrder(left) - gtDimensionDisplayOrder(right) || left.localeCompare(right),
    )
    .flatMap((id) => {
      const goodsId = gtDimensionDisplayGoodsId(id, resolve, text(ids[id]));
      if (!goodsId) return [];
      const value = chances ? number(chance[id]) : undefined;
      const own = heights[id];
      const height = isRecord(own) ? range(own.minY, own.maxY) : usual;
      return [
        {
          goodsId,
          chance: value !== undefined && value <= 1 ? value : undefined,
          tooltipNotes: height === usual ? undefined : [`Height: ${height}`],
        },
      ];
    });
}

// GTNEIOrePlugin PluginGT5VeinStat
function vein(record: SpecialRecord, resolve: SpecialResolver): NeiPage {
  const payload = record.payload as unknown as Payload;
  const slots: Slot[] = [];
  const title = text(payload.veinName) ?? `${humanizeGtOreName(record.title)} Vein`;
  const texts: NeiPage['texts'] = [{ text: title, x: WIDTH / 2, y: 3, align: 'center' }];
  const layers = list(payload.layers).filter(isRecord);
  for (const [index, role] of ['Primary', 'Secondary', 'Between', 'Sporadic'].entries()) {
    const y = 18 + 22 * index;
    const layer = layers.find(
      (candidate) => String(candidate.role ?? candidate.name).toLowerCase() === role.toLowerCase(),
    );
    const goods =
      layer && ore(resolve, layer.goodsIds ?? layer.oreGoodsId ?? layer.ores ?? [], layer.material);
    // NEI cycles through the ore in the stone of the planets it generates on.
    const blocks = isRecord(payload.oreBlocks)
      ? known(payload.oreBlocks[role.toLowerCase()], resolve)
      : [];
    texts.push({ text: role, x: 21, y });
    if (!goods) continue;
    slots.push(slot(3, y, blocks.length ? { goodsId: blocks[0]!, alternatives: blocks } : goods));
    texts.push({ text: name(resolve, goods), x: 21, y: y + 10, muted: true });
  }
  const worlds = dimensions(payload, resolve, true);
  // Asterisks mark the planets where the vein generates at another height.
  const marks = worlds.flatMap(({ tooltipNotes }, index) =>
    tooltipNotes
      ? [{ text: '*', x: 13 + 18 * (index % 9), y: 130 + 18 * Math.floor(index / 9) }]
      : [],
  );
  texts.push(
    ...marks,
    line(3, 110, 'Height: ', range(payload.minY, payload.maxY) + (marks.length ? '*' : '')),
    line(100, 110, 'Weight: ', number(payload.weight) ?? '?'),
    line(3, 120, 'Generated world: '),
  );
  return {
    width: WIDTH,
    height: 135 + 18 * Math.max(1, Math.ceil(worlds.length / 9)),
    framed: true,
    slots: [...slots, ...row(3, 130, worlds)],
    texts,
  };
}

// GTNEIOrePlugin PluginGT5SmallOreStat
function smallOre(record: SpecialRecord, resolve: SpecialResolver): NeiPage {
  const payload = record.payload as unknown as Payload;
  const goods = ore(resolve, payload.representativeOres ?? payload.ores ?? [], payload.material);
  const worlds = dimensions(payload, resolve, false);
  const listed = toSpecialDrops(payload.potentialDrops ?? payload.drops ?? []);
  const blocks = known(payload.oreBlocks, resolve);
  const drops = list(payload.dropSlots).flatMap((value): SpecialGoods[] => {
    const ids = known(value, resolve);
    const drop = listed.find(({ goodsId }) => ids.includes(goodsId));
    return drop ? [drop] : ids.length ? [{ goodsId: ids[0]!, alternatives: ids }] : [];
  });
  const material = text(payload.material) ?? record.title;
  return {
    width: WIDTH,
    height: 88 + 18 * Math.max(1, Math.ceil(worlds.length / 9)),
    framed: true,
    slots: [
      ...(blocks.length
        ? [slot(3, 19, { goodsId: blocks[0]!, alternatives: blocks })]
        : goods
          ? [slot(3, 19, goods)]
          : []),
      ...row(3, 53, drops.length ? drops : listed),
      ...row(3, 83, worlds),
    ],
    texts: [
      {
        text: `Small ${humanizeGtOreName(material)} Ore`,
        x: WIDTH / 2,
        y: 3,
        align: 'center',
      },
      line(23, 17, 'Height: ', range(payload.minY, payload.maxY)),
      line(23, 30, 'Amount per chunk: ', number(payload.amount) ?? '?'),
      line(3, 43, 'Drops: '),
      line(3, 73, 'Generated world: '),
    ],
  };
}

/** One slot of a loot bag. Drops of a group are won together, so their weights and chances add up. */
function lootSlot(drops: SpecialDrop[]): SpecialDrop {
  const [first] = drops as [SpecialDrop];
  const sum = (value: (drop: SpecialDrop) => number | undefined) =>
    drops.reduce((total, drop) => total + (value(drop) ?? 0), 0);
  const same = drops.every(
    ({ amount, randomAmount }) => amount === first.amount && randomAmount === first.randomAmount,
  );
  const random = first.randomAmount && (first.amount ?? 1) > 1;
  return {
    ...first,
    amount: same && !random ? first.amount : undefined,
    // Zero stands for no limit, which NEI doesn't mention.
    limit: first.limit || undefined,
    alternatives: drops.length > 1 ? drops.map(({ goodsId }) => goodsId) : undefined,
    alternativeAmounts: drops.map(({ amount }) => amount ?? 1),
    chance: first.chance === undefined ? undefined : sum(({ chance }) => chance),
    weight: first.weight === undefined ? undefined : sum(({ weight }) => weight),
    fortune:
      first.fortune &&
      (first.fortune.map((_, level) =>
        sum(({ fortune }) => fortune?.[level]),
      ) as typeof first.fortune),
    tooltipNotes: [
      ...(drops.length > 1 ? [`All ${drops.length} items drop together`] : []),
      ...(same && random ? [`Amount: 1–${first.amount}`] : []),
    ],
  };
}

/** LootBagRecipeHandler.getDropGroups, then its order: the likeliest slot first. */
function lootSlots(drops: readonly SpecialDrop[]): SpecialDrop[] {
  const groups = new Map<unknown, SpecialDrop[]>();
  for (const drop of drops) {
    const key = drop.groupId?.toLowerCase() ?? drop;
    const group = groups.get(key);
    if (group) group.push(drop);
    else groups.set(key, [drop]);
  }
  return [...groups.values()]
    .map(lootSlot)
    .sort((left, right) => (right.weight ?? 0) - (left.weight ?? 0));
}

// EnhancedLootBags LootBagRecipeHandler
function lootBag(record: SpecialRecord): NeiPage {
  const payload = record.payload as unknown as Payload;
  const bag = toSpecialGoods(payload.bagGoodsId ?? payload.bag);
  const drops = lootSlots(toSpecialDrops(payload.drops ?? record.outputs ?? []));
  const rows = Math.max(1, Math.ceil(drops.length / 9));
  return {
    width: WIDTH,
    height: 38 + 18 * rows,
    picker: 'Items that drop together',
    // NEI has them only in the tooltips, where Fortune's effect is hard to see.
    showChance: true,
    grids: [
      { x: 2, y: 3, columns: 1, rows: 1 },
      { x: 2, y: 32, columns: 9, rows },
    ],
    slots: [...(bag ? [slot(3, 4, bag)] : []), ...row(3, 33, drops)],
    // As in NEI, the drops of that other bag are on its own page.
    texts:
      payload.combineWithTrash === true
        ? [
            { text: 'Also has loot from:', x: 24, y: 4 },
            { text: text(payload.lootGroup) ?? 'Trash', x: 24, y: 13, muted: true },
          ]
        : [],
  };
}

// Blood Magic's own orbs in NEIConfig.getOrbsByCapacity order.
const BLOOD_ORBS: ReadonlyArray<[string, number]> = [
  ['weak', 5_000],
  ['apprentice', 25_000],
  ['magician', 150_000],
  ['master', 1_000_000],
  ['archmage', 10_000_000],
  ['transcendent', 30_000_000],
];

/** The page's four info icons: CostInfo, RadiusInfo, RitualInfo and ReagentInfo. */
function meteorIcons(payload: Payload): Slot[] {
  const cost = number(payload.cost ?? payload.lpCost) ?? 0;
  const [orb] = BLOOD_ORBS.find(([, capacity]) => capacity >= cost) ?? BLOOD_ORBS.at(-1)!;
  const radius = number(payload.radius);
  const activation = number(payload.lpCost);
  const reagents = list(payload.reagents)
    .filter(isRecord)
    .map(({ name, effect }) => `${humanizeSpecialName(String(name))}: ${String(effect)}`);
  const icon = (x: number, y: number, goodsId: string, tooltipNotes: string[]) =>
    slot(x, y, { goodsId, tooltipNotes });
  return [
    icon(30, 4, `i:AWWayofTime:${orb}BloodOrb:0`, ['LP needed for the summoning']),
    icon(
      120,
      4,
      'i:AWWayofTime:demonPlacer:0',
      radius === undefined ? [] : [`Meteor diameter: ${2 * radius + 1}`],
    ),
    icon(0, 0, text(payload.crystalGoodsId) ?? 'i:AWWayofTime:activationCrystal:0', [
      `Ritual: ${text(payload.ritualName) ?? 'Mark of the Falling Tower'}`,
      ...(activation === undefined
        ? []
        : [`Activation cost: ${activation.toLocaleString('en-US')} LP`]),
    ]),
    icon(150, 0, 'i:AWWayofTime:blockReagentConduit:0', reagents),
  ];
}

// Blood Magic NEIMeteorRecipeHandler
function meteor(record: SpecialRecord): NeiPage {
  const payload = record.payload as unknown as Payload;
  const focus = toSpecialGoods(payload.focus ?? payload.focusGoodsId);
  const estimated = isRecord(payload.estimatedAmounts) ? payload.estimatedAmounts : {};
  const outputs = toSpecialDrops(payload.outputs ?? record.outputs ?? []).map((output) => {
    const amount = output.estimatedAmount ?? number(estimated[output.goodsId]);
    if (amount === undefined) return output;
    const note = `Estimated amount: ${amount.toLocaleString('en-US')}`;
    return { ...output, tooltipNotes: [...(output.tooltipNotes ?? []), note] };
  });
  // Ores by weight, then the filler blocks on rows of their own.
  const byWeight = (role: boolean) =>
    outputs
      .filter((output) => (output.role === 'filler') === role)
      .sort((left, right) => (right.weight ?? 0) - (left.weight ?? 0));
  const ores = byWeight(false);
  const oreRows = Math.ceil(ores.length / 9);
  const filler = byWeight(true);
  const cost = number(payload.cost ?? payload.lpCost);
  const rows = Math.max(7, oreRows + Math.ceil(filler.length / 9));
  return {
    artKey: 'WayofTime.alchemicalWizardry.client.nei.NEIMeteorRecipeHandler|Meteor Ritual',
    artHeight: 36,
    width: WIDTH,
    height: 40 + 18 * rows,
    grids: [{ x: 2, y: 36, columns: 9, rows }],
    slots: [
      ...(focus ? [slot(75, 4, focus)] : []),
      ...row(3, 37, ores),
      ...row(3, 37 + 18 * oreRows, filler),
      ...meteorIcons(payload),
    ],
    texts: [
      ...(cost === undefined
        ? []
        : [
            {
              text: cost.toLocaleString('en-US'),
              x: 39,
              y: 22,
              align: 'center' as const,
              muted: true,
            },
          ]),
      ...(payload.radius === undefined
        ? []
        : [{ ...line(129, 22, 'Radius: ', String(payload.radius)), align: 'center' as const }]),
    ],
  };
}

/** The handler expands every alternative of a stack into its own slot. */
function tradeStacks(value: unknown, role: string): SpecialGoods[] {
  return list(value).flatMap((candidate) => {
    if (!isRecord(candidate)) {
      const goods = toSpecialGoods(candidate);
      return goods ? [{ ...goods, role }] : [];
    }
    const ids = list(candidate.goodsIds);
    const amount = number(role === 'currency' ? candidate.value : candidate.amount);
    const oreDictionary = text(candidate.oreDictionary);
    return (ids.length ? ids : [candidate]).flatMap((id) => {
      const goods = toSpecialGoods(id);
      if (!goods) return [];
      const oreDictionaryId = oreDictionary ? `o:${oreDictionary}` : goods.oreDictionaryId;
      return [{ ...goods, amount, role, oreDictionaryId }];
    });
  });
}

// VendingMachine NeiRecipeHandler
function vending(record: SpecialRecord): NeiPage {
  const payload = record.payload as unknown as Payload;
  const requirements = list(payload.requirements).map((value) => {
    const questId = vendingQuestId(value);
    if (questId) return { questId };
    const type = isRecord(value) ? text(value.type)?.split('.').pop() : text(value);
    return { text: humanizeSpecialName((type ?? 'Unknown').replace(/Condition$/i, '')) };
  });
  const inputs = [
    ...tradeStacks(payload.fromCurrency, 'currency'),
    ...tradeStacks(payload.fromItems, 'input'),
    ...tradeStacks(payload.nonConsumedItems, 'tool'),
  ];
  const order = list(payload.inputOrder);
  const place = ({ goodsId }: SpecialGoods) => {
    const index = order.indexOf(goodsId);
    return index < 0 ? order.length : index;
  };
  if (order.length) inputs.sort((left, right) => place(left) - place(right));
  return {
    artKey: 'com.cubefury.vendingmachine.integration.nei.NeiRecipeHandler|Vending Machine',
    width: WIDTH,
    height: requirements.length ? 75 + 10 * requirements.length : 62,
    slots: [...row(3, 7, inputs, 4), ...row(93, 7, tradeStacks(payload.toItems, 'output'), 4)],
    texts: requirements.length
      ? [
          { text: 'Requirements:', x: 2, y: 63 },
          ...requirements.map((requirement, index) => ({
            text: 'Quest info unavailable',
            x: 2,
            y: 73 + 10 * index,
            ...requirement,
          })),
        ]
      : [],
  };
}

/** One slot that cycles through every accepted block. */
function anyOf(resolve: SpecialResolver, value: unknown): SpecialGoods[] {
  const goods = toSpecialGoodsList(value);
  const choices = new Set(
    goods.flatMap((item) => {
      const group = resolve(item.oreDictionaryId ?? item.goodsId);
      const ids = group?.members?.length ? group.members : (item.alternatives ?? [item.goodsId]);
      return ids.filter((id) => resolve(id));
    }),
  );
  if (!choices.size) return goods.slice(0, 1);
  const alternatives = [...choices];
  const oreDictionaryId = goods.length === 1 ? goods[0]!.oreDictionaryId : undefined;
  return [{ goodsId: alternatives[0]!, alternatives, oreDictionaryId }];
}

function seedOf(record: SpecialRecord, payload: Payload): SpecialGoods | undefined {
  const isSeed = (id: string) => /:genericSeed:/.test(id);
  return (
    toSpecialGoods(payload.outputSeed) ??
    toSpecialGoodsList(record.inputs ?? []).find((item) => isSeed(item.goodsId)) ??
    toSpecialGoods(record.goodsIds?.find(isSeed))
  );
}

const notes = (x: number, y: number, values: unknown): NeiPage['texts'] =>
  list(values).map((value, index) => ({ text: String(value), x, y: y + 10 * index, fit: WIDTH }));

const growthRules = (payload: Payload, blocks: readonly SpecialGoods[]) =>
  list(payload.requirements).filter(
    (rule) => !blocks.length || !/ under it to grow$/i.test(String(rule)),
  );

// CropsNH NEICropsNHCropHandler
function crop(record: SpecialRecord, resolve: SpecialResolver): NeiPage {
  const payload = record.payload as unknown as Payload;
  const seed = seedOf(record, payload);
  const chance = number(payload.dropChance);
  const biomes = list(payload.likedBiomeTags)
    .map((tag) => humanizeSpecialName(String(tag).toLowerCase()))
    .join(', ');
  const facts: Array<[string, string | number | undefined]> = [
    ['Tier: ', number(payload.tier)],
    ['Growth Points: ', number(payload.durationTicks)?.toLocaleString('en-US')],
    ['Drop Multiplier: ', chance && Number(chance.toFixed(2))],
  ];
  const texts: NeiPage['texts'] = facts
    .filter(([, value]) => value !== undefined)
    .map(([label, value], index) => line(0, 85 + 10 * index, label, value));
  const below = () => 10 + Math.max(75, ...texts.map((entry) => entry.y));
  if (biomes) texts.push({ ...line(0, below(), 'Likes: ', biomes), fit: WIDTH });
  // NEI shows the block below in its own slot and does not repeat it as a sentence.
  const blocks = anyOf(resolve, payload.underBlocks ?? payload.blocksUnder);
  texts.push(...notes(0, below(), growthRules(payload, blocks)));
  return {
    background: 'crops-cropList.png',
    width: WIDTH,
    height: below(),
    showChance: true,
    slots: [
      ...(seed ? [slot(33, 20, seed)] : []),
      ...row(33, 41, anyOf(resolve, payload.soils)),
      ...row(33, 62, blocks),
      ...row(104, 16, toSpecialDrops(payload.drops ?? []), 3),
    ],
    texts,
  };
}

// CropsNH NEICropsNHCropstickBreedingHandler
function breeding(record: SpecialRecord, resolve: SpecialResolver): NeiPage {
  const payload = record.payload as unknown as Payload;
  const seed = seedOf(record, payload);
  const parents = toSpecialGoodsList(payload.parents);
  const blocks = anyOf(resolve, payload.blocksUnder ?? payload.underBlocks);
  const texts = notes(0, 88, growthRules(payload, blocks));
  return {
    background: parents.length > 2 ? 'crops-breeding4.png' : 'crops-breeding2.png',
    width: WIDTH,
    height: 88 + 10 * texts.length,
    slots: [
      ...parents.slice(0, 4).map((parent, index) => slot([44, 106, 23, 127][index]!, 22, parent)),
      ...(seed ? [slot(75, 22, seed)] : []),
      ...row(75, 43, anyOf(resolve, payload.soils)),
      ...row(75, 64, blocks),
    ],
    texts,
  };
}

// CropsNH NEICropsNHMutationPoolHandler
function pool(record: SpecialRecord): NeiPage {
  const payload = record.payload as unknown as Payload;
  const members = toSpecialGoodsList(payload.memberSeeds);
  const rows = Math.max(1, Math.ceil(members.length / 9));
  return {
    width: WIDTH,
    height: 20 + 18 * rows,
    grids: [{ x: 2, y: 0, columns: 9, rows }],
    slots: row(3, 1, members),
    texts: [
      line(2, 2 + 18 * rows, 'Pool: ', humanizeSpecialName(text(payload.poolName) ?? record.title)),
    ],
  };
}

const MOB_DROP_GROUPS = [
  ['NORMAL', 'Normal drops'],
  ['RARE', 'Rare drops'],
  ['ADDITIONAL', 'Additional drops'],
] as const;

// MobsInfo MobHandler. MobInfoHeader draws the portrait and the info button.
function mob(record: SpecialRecord): NeiPage {
  const payload = record.payload as unknown as Payload;
  const health = number(payload.health);
  const lines: Array<{ text: string; color?: number }> = [
    { text: record.title },
    { text: `Mod: ${text(payload.mod) ?? '?'}` },
    { text: `Max health: ${health === undefined ? '?' : health.toFixed(1)}` },
    payload.alwaysInfernal === true
      ? { text: 'Always infernal', color: 0xff0000 }
      : payload.infernal === true
        ? { text: 'Can spawn infernal', color: 0xff0000 }
        : { text: 'Never infernal' },
    ...(payload.peaceful === true ? [{ text: 'Allowed in peaceful', color: 0x005500 }] : []),
  ];
  // Lines only NEI knows, such as spawn places and the crusher's usage.
  const captured = list(payload.lines) as typeof lines;
  if (captured.length) lines.splice(1, lines.length, ...captured);
  const texts: NeiPage['texts'] = lines.map((entry, index) => ({
    ...entry,
    x: 57,
    y: 7 + 10 * index,
  }));
  const souls = list(payload.soulGoodsIds).map(String);
  const slots: Slot[] = souls.length
    ? [slot(38, 44, { goodsId: souls[0]!, alternatives: souls })]
    : [];
  const grids: NeiPage['grids'] = [];
  let y = Math.max(83, 7 + 10 * lines.length);
  for (const [id, label] of MOB_DROP_GROUPS) {
    const drops = (record.outputs ?? []).filter((drop) => (drop.groupId ?? 'NORMAL') === id);
    if (!drops.length) continue;
    const rows = Math.ceil(drops.length / 8);
    texts.push({ text: label, x: 6, y });
    grids.push({ x: 6, y: y + 11, columns: 8, rows });
    slots.push(...row(7, y + 12, drops, 8));
    y += 17 + 18 * rows;
  }
  return {
    background: 'mob-info-header.png',
    width: 168,
    height: y,
    showChance: true,
    picker: 'Items with this mob',
    grids,
    slots,
    texts,
  };
}

// Botania RecipeHandlerLexicaBotania. The art above the title is the book itself.
function lexica(record: SpecialRecord): NeiPage {
  const payload = record.payload as unknown as Payload;
  const [item] = record.outputs ?? [];
  const tagline = text(payload.entryTagline);
  const knowledge = text(payload.entryKnowledge);
  const texts: NeiPage['texts'] = [
    { text: `§n${text(payload.entryTitle) ?? record.title}`, x: 82, y: 30, align: 'center' },
  ];
  if (knowledge) texts.push({ text: knowledge, x: 82, y: 42, align: 'center', muted: true });
  if (tagline) texts.push(...paragraph(5, 54, `"${tagline}"`));
  let y = Math.max(80, texts[texts.length - 1]!.y + 10);
  const label = text(payload.entryInfoLabel);
  if (label) texts.push({ text: label, x: 82, y, align: 'center' });
  if (label) y += 12;
  // Without a label, the text only says that the entry has no extra info.
  const info = label && text(payload.entryInfo);
  if (info) texts.push(...paragraph(5, y, info));
  return {
    artKey:
      'vazkii.botania.client.integration.nei.recipe.RecipeHandlerLexicaBotania|Lexica Botania',
    artHeight: 26,
    width: WIDTH,
    height: texts[texts.length - 1]!.y + 11,
    slots: item ? [slot(91, 5, item)] : [],
    texts,
  };
}

interface CapturedPage {
  width: number;
  height: number;
  positions: Array<[number, number]>;
  regions?: Array<[number, number]>;
}

/** Slots where the exporter recorded them, over the handler's captured art. */
function captured(record: SpecialRecord, artKey?: string): NeiPage {
  const layout = record.payload as unknown as CapturedPage;
  const goods = [...(record.inputs ?? []), ...(record.outputs ?? [])];
  const slots = goods.flatMap((item, index): Slot[] => {
    const position = layout.positions[index];
    if (!position) return [];
    const placed = slot(...position, item);
    const [width, height] = layout.regions?.[index] ?? [16, 16];
    return [width === 16 && height === 16 ? placed : { ...placed, tank: true, width, height }];
  });
  return { artKey, width: layout.width, height: layout.height, slots, texts: [] };
}

/** Facts NEI does not print stay reachable in a slot's tooltip. */
function withNotes(page: NeiPage, index: number, notes: Array<string | false>): NeiPage {
  const added = notes.filter((note) => note !== false);
  const target = page.slots.at(index);
  if (target?.goods && added.length)
    target.goods = {
      ...target.goods,
      tooltipNotes: [...(target.goods.tooltipNotes ?? []), ...added],
    };
  return page;
}

const BOTANIA = 'vazkii.botania.client.integration.nei.recipe.RecipeHandler';
const BLOOD_MAGIC = 'WayofTime.alchemicalWizardry.client.nei.NEI';
const TINKERS = 'tconstruct.plugins.nei.RecipeHandler';

/**
 * Botania draws its mana bar in the background. The captured art shows the bar
 * of one recipe, so the art stops above it and the page draws its own.
 */
const botania =
  (artKey: string, bar?: { y: number; unit: number; artHeight: number }) =>
  (record: SpecialRecord): NeiPage => {
    const page = captured(record, BOTANIA + artKey);
    const mana = number((record.payload as unknown as Payload).mana);
    if (!bar) return page;
    page.artHeight = bar.artHeight;
    if (!mana) return page;
    const fill = Math.min(100, Math.max(1, Math.floor(mana / bar.unit)));
    page.manaBar = { x: 32, y: bar.y, fill };
    return withNotes(page, -1, [`Mana: ${mana.toLocaleString('en-US')}`]);
  };

function floatingFlowers(record: SpecialRecord): NeiPage {
  // The handler lists no pages of its own to capture art from.
  const page = captured(record);
  return {
    ...page,
    grids: page.slots.map(({ x, y }) => ({ x: x - 1, y: y - 1, columns: 1, rows: 1 })),
  };
}

function altar(record: SpecialRecord): NeiPage {
  const payload = record.payload as unknown as Payload;
  const consumption = number(payload.consumption);
  const drain = number(payload.drain);
  return withNotes(
    {
      ...captured(record, `${BLOOD_MAGIC}AltarRecipeHandler|Altar of GregoriusT's Blood`),
      texts: [
        { text: `Tier: ${String(payload.altarTier)}`, x: 78, y: 5, muted: true },
        { text: `LP: ${String(payload.lifePoints)}`, x: 78, y: 15, muted: true },
      ],
    },
    -1,
    [
      !!consumption && `Consumption: ${consumption} LP/t`,
      !!drain && `Drain: ${drain} LP/t when the altar runs dry`,
    ],
  );
}

function alchemy(record: SpecialRecord): NeiPage {
  const payload = record.payload as unknown as Payload;
  return withNotes(
    {
      ...captured(record, `${BLOOD_MAGIC}AlchemyRecipeHandler|Alchemic Chemistry Set`),
      texts: [
        {
          text: `${String(payload.lifePoints)}LP`,
          x: 144,
          y: 28,
          align: 'center',
          muted: true,
        },
      ],
    },
    -1,
    [!!number(payload.orbTier) && `Orb tier: ${String(payload.orbTier)}`],
  );
}

function calcinator(record: SpecialRecord): NeiPage {
  const payload = record.payload as unknown as Payload;
  const amount = number(payload.reagentAmount);
  return {
    ...captured(record, `${BLOOD_MAGIC}CalcinatorHandler|Alchemic Calcinator`),
    texts: [
      { text: `${amount?.toLocaleString('en-US') ?? '?'} AR`, x: 112, y: 19 },
      {
        text: text(payload.reagentName) ?? '?',
        x: 114,
        y: 29,
        color: number(payload.reagentColour),
      },
    ],
  };
}

function melting(record: SpecialRecord): NeiPage {
  const { temperature } = record.payload as unknown as Payload;
  return {
    ...captured(record, `${TINKERS}Melting|Smeltery Melting`),
    texts: [
      {
        text: `${number(temperature)?.toLocaleString('en-US') ?? '?'} C`,
        x: 81,
        y: 9,
        align: 'center',
      },
    ],
  };
}

function casting(record: SpecialRecord): NeiPage {
  const payload = record.payload as unknown as Payload;
  const ticks = number(payload.coolingTicks);
  const page = captured(record, `${TINKERS}CastingTable|Casting Table`);
  // Metal, then the cast when there is one, then the result.
  if (page.slots.length > 2)
    withNotes(page, 1, [payload.consumesCast ? 'Consumed when casting' : 'Not consumed']);
  return withNotes(page, -1, [!!ticks && `Cooling time: ${ticks} ticks`]);
}

const PAGES: Partial<
  Record<SpecialCategory, (record: SpecialRecord, resolve: SpecialResolver) => NeiPage>
> = {
  gtOreVein: vein,
  gtSmallOre: smallOre,
  lootBag,
  meteorRitual: meteor,
  vending,
  crop,
  cropBreeding: breeding,
  cropPool: pool,
  'mob-info': mob,
  'botania-lexica': lexica,
  'botania-petal-apothecary': botania('PetalApothecary|Petal Apothecary'),
  'botania-runic-altar': botania('RunicAltar|Runic Altar', { y: 113, unit: 1000, artHeight: 110 }),
  'botania-mana-pool': botania('ManaPool|Mana Infusion', { y: 80, unit: 100, artHeight: 68 }),
  'botania-elven-trade': botania('ElvenTrade|Elven Trade'),
  'botania-brewery': botania('Brewery|Botanical Brewery', { y: 67, unit: 1000, artHeight: 65 }),
  'botania-pure-daisy': botania('PureDaisy|Pure Daisy'),
  'botania-floating-flowers': floatingFlowers,
  'blood-magic-altar': altar,
  'blood-magic-alchemy': alchemy,
  'blood-magic-calcinator': calcinator,
  'blood-magic-orb-shaped': (record) =>
    captured(record, `${BLOOD_MAGIC}BloodOrbShapedHandler|Shaped Orb Crafting`),
  'tinkers-smeltery-melting': melting,
  'tinkers-casting-table': casting,
};

/**
 * BetterQuesting's page: what a quest needs, then what it gives. The game puts a
 * stand-in for the quest before the rewards, which its name already covers here, and
 * drops everything past sixteen slots, where these grids grow instead.
 * `QuestRecipeHandler.CachedQuestRecipe`, 3.8.92-GTNH.
 */
function quest(record: SpecialRecord): NeiPage {
  const needs = record.inputs ?? [];
  const gives = record.outputs ?? [];
  const extra = Math.max(0, Math.ceil(Math.max(needs.length, gives.length) / 4) - 4) * 18;
  const bottom = 100;
  return {
    artKey: 'bq_standard.integration.nei.QuestRecipeHandler|BetterQuesting',
    width: WIDTH,
    height: 105 + extra,
    pieces: [
      { from: [0, 0, WIDTH, bottom], to: [0, 0] },
      ...Array.from({ length: extra / 18 }, (_, index) => ({
        from: [0, bottom - 18, WIDTH, 18] as [number, number, number, number],
        to: [0, bottom + 18 * index] as [number, number],
      })),
      { from: [0, bottom, WIDTH, 5], to: [0, bottom + extra] },
    ],
    slots: [...row(3, 29, needs, 4), ...row(93, 29, gives, 4)],
    texts: [],
    quest: {
      id: (record.payload as { questId: string }).questId,
      nameY: 16,
    },
  };
}

type HandlerPage = NeiPage & { slotPositions?: Array<[number, number]> };
type Piece = NonNullable<NeiPage['pieces']>[number];

/** Forestry produce pages repeat one band of slots per row of products. */
function produce(page: HandlerPage): Partial<NeiPage> {
  const row = 27;
  const column = 90;
  const special = page.texts.find(({ text }) => text === 'Spec:');
  const primary = special ? Math.round((special.y - 40) / row) + 1 : 1;
  const rows = Math.round((page.height - 84) / row) + 2;
  const right = (y: number, height: number, to: number): Piece => ({
    from: [column, y, WIDTH - column, height],
    to: [column, to],
  });
  const pieces: Piece[] = [{ from: [0, 0, column, 61], to: [0, 0] }, right(0, 7, 0)];
  for (let index = 0; index < primary; index++) pieces.push(right(7, row, 7 + row * index));
  pieces.push(right(34, 1, 7 + row * primary));
  for (let index = primary; index < rows; index++)
    pieces.push(right(35, 26, 8 + row * index), right(34, 1, 7 + row * (index + 1)));
  // The blank left half under the bee or tree.
  for (let y = 61; y < 7 + row * rows; y += 18)
    pieces.push({
      from: [0, 42, column, Math.min(18, 7 + row * rows - y)],
      to: [0, y],
    });
  pieces.push({ from: [0, 61, WIDTH, 2], to: [0, 7 + row * rows] });
  return { pieces };
}

const framed = (): Partial<NeiPage> => ({ artKey: undefined, framed: true });

/** Crafting pages that borrow NEI's own crafting table picture. */
const craftingTable = (): Partial<NeiPage> => ({
  artKey: 'codechicken.nei.recipe.ShapedRecipeHandler|Shaped Crafting',
});

const lightInk = (): Partial<NeiPage> => ({ inkArt: 'faint' });

const centered = (text: string, x: number, y: number) => ({
  text,
  x,
  y,
  align: 'center' as const,
});

type Area = [x: number, y: number, width: number, height: number];
/** Where the captured art of TC NEI Additions shows the aspects of the first recipe. */
const ARCANE_ASPECTS: Area = [24, 114, 142, 18];

/** The four sides around an area that every recipe fills in its own way. */
const withoutAspects =
  ([x, y, width, height]: Area) =>
  (): Partial<NeiPage> => ({
    inkArt: 'solid',
    pieces: (
      [
        [0, 0, 166, y],
        [0, y, x, height],
        [x + width, y, 166 - x - width, height],
        [0, y + height, 166, 140 - y - height],
      ] as Area[]
    )
      .filter(([, , wide, high]) => wide > 0 && high > 0)
      .map((from): Piece => ({ from, to: [from[0], from[1]] })),
  });

/**
 * Handlers that build their background from the recipe. The captured art shows
 * their first page, so other pages take it apart or replace it.
 */
const BACKGROUNDS: Record<string, (page: HandlerPage) => Partial<NeiPage>> = {
  'net.bdew.neiaddons.forestry.bees.BeeProduceHandler': produce,
  'net.bdew.neiaddons.forestry.trees.TreeProduceHandler': produce,
  'thaumic.tinkerer.client.nei.NEIInfusedSeedRecipeHandler': (page) => ({
    artHeight: 35,
    grids: [{ x: 2, y: 35, columns: 9, rows: Math.max(1, Math.round((page.height - 42) / 18)) }],
  }),
  'micdoodle8.mods.galacticraft.planets.mars.nei.CargoRocketRecipeHandler': (page) => ({
    // The chest slot starts above the page, where the captured art ends.
    grids: page.slots
      .filter(({ y }) => y < 1)
      .map(({ x, y }) => ({ x: x - 1, y: y - 1, columns: 1, rows: 1 })),
  }),
  'com.kuba6000.mobsinfo.nei.VillagerTradesHandler': (page) => ({
    pieces: [
      { from: [0, 0, 168, 94], to: [0, 0] },
      // Every trade ends in one result slot.
      ...page.slots
        .filter((slot) => (slot as { role?: string }).role === 'output')
        .map(({ x, y }): Piece => ({ from: [6, 94, 77, 18], to: [x - 60, y - 1] })),
    ],
  }),
  'com.gtnewhorizons.aspectrecipeindex.nei.AspectCombinationHandler': (page) => {
    const primal = page.slots.length === 1;
    return {
      inkArt: 'faint',
      pieces: [{ from: [66, 0, 34, 24], to: primal ? [66, 0] : [33, 8] }],
      texts: [
        ...page.texts,
        ...(primal
          ? [centered('Primal Aspect', 84, 25)]
          : [centered('=', 68, 17), centered('+', 100, 17)]),
      ],
    };
  },
  // GTNH 2.8 shows aspects with TC NEI Additions, whose pages have no picture behind the result.
  'ru.timeconqueror.tcneiadditions.nei.AspectCombinationHandler': (page) => ({
    // "Primal Aspect" is below the end of the page.
    height: page.slots.length === 1 ? 36 : page.height,
    texts: [
      ...page.texts,
      ...(page.slots.length === 1
        ? [centered('Primal Aspect', 83, 25)]
        : [centered('=', 67, 10), centered('+', 99, 10)]),
    ],
  }),
  'ru.timeconqueror.tcneiadditions.nei.arcaneworkbench.ArcaneCraftingShapedHandler':
    withoutAspects(ARCANE_ASPECTS),
  'ru.timeconqueror.tcneiadditions.nei.arcaneworkbench.ArcaneCraftingShapelessHandler':
    withoutAspects(ARCANE_ASPECTS),
  'ru.timeconqueror.tcneiadditions.nei.TCNACrucibleRecipeHandler': withoutAspects([58, 74, 44, 20]),
  'ru.timeconqueror.tcneiadditions.nei.TCNAInfusionRecipeHandler': withoutAspects([
    0, 126, 166, 14,
  ]),
  'com.gtnewhorizons.aspectrecipeindex.nei.arcaneworkbench.WandRecipeHandler': lightInk,
  'dev.rndmorris.salisarcana.common.compat.nei.WandCoreSubstitutionHandler': lightInk,
  'dev.rndmorris.salisarcana.common.compat.nei.WandCapSubstitutionHandler': lightInk,
  'thaumic.tinkerer.client.nei.NEINecromancyHandler': lightInk,
  'com.brandon3055.draconicevolution.integration.nei.ReactorNEIHandler': () => ({
    artKey: undefined,
    background: 'draconic-reactor.png',
  }),
  'gtneioreplugin.plugin.gregtech5.PluginGT5UndergroundFluid': framed,
  'gregtech.nei.GTNEIImprintHandler': craftingTable,
  'gregtech.nei.GTNEIMacerationStackConversion': craftingTable,
  // RitualInfo and ReagentInfo, which NEI draws on the tab's first page.
  'WayofTime.alchemicalWizardry.client.nei.NEIBindingRitualHandler': (page) => ({
    slots: [
      ...page.slots,
      slot(0, 0, {
        goodsId: 'i:AWWayofTime:activationCrystal:0',
        tooltipNotes: ['Ritual: Ritual of Binding'],
      }),
      slot(150, 0, {
        goodsId: 'i:AWWayofTime:blockReagentConduit:0',
        tooltipNotes: ['No reagents can be added to this ritual.'],
      }),
    ],
  }),
};

/** A page captured from a handler, over the background it draws for this recipe. */
function handlerPage(record: SpecialRecord): NeiPage {
  const captured = record.payload as unknown as HandlerPage;
  const own = BACKGROUNDS[captured.artKey?.split('|')[0] ?? '']?.(captured);
  const page: NeiPage = { ...captured, ...own };
  if (captured.slotPositions)
    // Several tabs share this name, so none of them can own the captured art.
    Object.assign(page, {
      artKey: undefined,
      grids: captured.slotPositions.map(([x, y]) => ({
        x: x - 1,
        y: y - 1,
        columns: 1,
        rows: 1,
      })),
    });
  const notes = captured.gauges?.map(({ note }) => note);
  if (notes?.length) {
    // Touch has no hover, so the last slot repeats what the power bar says.
    const index = page.slots.length - 1;
    page.slots = page.slots.map((entry, position) =>
      position === index
        ? { ...entry, goods: { ...nativeSlotGoods(entry), tooltipNotes: notes } }
        : entry,
    );
  }
  return page;
}

/** The NEI page of a record, or undefined for a handler with its own renderer. */
export function nativePage(record: SpecialRecord, resolve: SpecialResolver): NeiPage | undefined {
  if (record.category.startsWith('nei-')) return handlerPage(record);
  if (record.category === 'quest') return quest(record);
  const category = specialCategory(record.category);
  return category && PAGES[category]?.(record, resolve);
}
