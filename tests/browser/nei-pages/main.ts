import { mount, unmount } from 'svelte';
import '../../../src/app.css';
import '../../../src/mc-controls.css';
import { DatasetRepository } from '../../../src/lib/dataset/dataset';
import RecipeCard from '../../../src/lib/recipes/RecipeCard.svelte';
import SpecialCard from '../../../src/lib/special/SpecialCard.svelte';
import type { NeiPage } from '../../../src/lib/special/neiPage';
import type { OreScene } from '../../../src/lib/special/oreDiagram';
import type { SpecialRecord } from '../../../src/lib/special/specialData';
import type { Recipe } from '../../../src/lib/types';

declare global {
  var showNeiPage: typeof show;
  var inspectNeiPage: (texts: string[]) => {
    extraText: string[];
    missingText: string[];
    overlaps: string[];
  };
}

/** The page NEI drew, as the export recorded it. */
interface NativePage {
  class: string;
  tabName: string;
  key: string;
  /** Goods of every slot. */
  slots: string[][];
  texts: string[];
  positions: string;
  page: number;
}

const target = document.getElementById('app')!;
const version = new URLSearchParams(location.search).get('version') ?? undefined;
const repository = await DatasetRepository.load(version);
const { specialViewTypes: viewTypes, neiRegistry } = repository;
const records = new Map<string, Promise<Array<SpecialRecord | Recipe>>>();
let shown: ReturnType<typeof mount> | undefined;
/** What the slots of the shown diagram print on another turn. */
let otherTurns = new Set<string>();

function goodsOf(record: SpecialRecord | Recipe): Set<string> {
  if (!('category' in record))
    return new Set(
      [...record.inputs, ...record.outputs].flatMap((io) => io.alternatives ?? [io.id]),
    );
  return new Set(record.goodsIds);
}

/** What each slot of a diagram can print. Slots take turns showing their goods. */
function diagramTexts({ groups, text = [] }: OreScene): Array<Set<string>> {
  return [
    ...text.map((line) => new Set([plain(line.text)])),
    ...groups.flatMap(({ components }) => [
      new Set(components.map(({ amount = 1 }) => (amount === 1 ? '' : String(amount)))),
      new Set(components.map(({ info = '' }) => plain(info).replaceAll(',', ''))),
    ]),
  ];
}

/** The capture has no goods for a diagram, so it is found by what its slots print. */
function diagramLikeness(page: NativePage, scene: OreScene): number {
  const places = diagramTexts(scene).sort((left, right) => left.size - right.size);
  const texts = page.texts.map((text) => plain(text).replaceAll(',', ''));
  let found = 0;
  for (const text of texts) {
    const place = places.findIndex((options) => options.has(text));
    if (place < 0) continue;
    places.splice(place, 1);
    found++;
  }
  const extra = places.filter((options) => !options.has('')).length;
  return found / (texts.length + extra || 1);
}

/** The share of goods both have. Text decides between pages with the same goods. */
function likeness(page: NativePage, record: SpecialRecord | Recipe): number {
  const payload =
    'payload' in record ? (record.payload as Partial<NeiPage> & { nativeScene?: OreScene }) : {};
  if (payload.nativeScene && !page.slots.length) return diagramLikeness(page, payload.nativeScene);
  // A page stored as NEI drew it is found by what is written and placed where.
  if (Array.isArray(payload.texts) && Array.isArray(payload.slots)) {
    const same =
      JSON.stringify(payload.slots.map(({ x, y }) => [x, y])) === page.positions &&
      JSON.stringify(payload.texts.map((line) => line.text)) === JSON.stringify(page.texts);
    if (!same) return 0;
  }
  const goods = goodsOf(record);
  const native = new Set(page.slots.flat());
  const shared = [...native].filter((id) => goods.has(id)).length;
  const words = JSON.stringify(record);
  const read = page.texts.filter((text) => words.includes(text)).length;
  return shared / (native.size + goods.size - shared || 1) + read / 1000;
}

/** Formatting codes, spaces and line breaks don't count: the browser wraps for itself. */
const plain = (text: string): string => text.replace(/§.|\s/gu, '');

/** Pairs of words drawn over each other. Amounts belong on top of their icon. */
function overlaps(): string[] {
  const words: Array<{ node: Node; text: string; rect: DOMRect }> = [];
  const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent!.trim();
    if (!text || !node.parentElement!.checkVisibility({ visibilityProperty: true })) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    // Text cut off with an ellipsis still reports its full width.
    let limit = Infinity;
    for (let holder = node.parentElement!; holder !== target; holder = holder.parentElement!)
      if (getComputedStyle(holder).overflowX !== 'visible')
        limit = Math.min(limit, holder.getBoundingClientRect().right);
    for (const { left, top, right, height } of range.getClientRects()) {
      const width = Math.min(right, limit) - left;
      if (width > 1 && height > 1)
        words.push({ node, text, rect: new DOMRect(left, top, width, height) });
    }
  }
  return words.flatMap((left, index) =>
    words.slice(index + 1).flatMap((right) => {
      const width =
        Math.min(left.rect.right, right.rect.right) - Math.max(left.rect.left, right.rect.left);
      const height =
        Math.min(left.rect.bottom, right.rect.bottom) - Math.max(left.rect.top, right.rect.top);
      const line = Math.min(left.rect.height, right.rect.height);
      return left.node !== right.node && width > 4 && height > line / 2
        ? [`${left.text} / ${right.text}`]
        : [];
    }),
  );
}

globalThis.inspectNeiPage = (texts: string[]) => {
  const drawn = plain(target.textContent);
  const native = plain(texts.join(''));
  const lines = [...target.querySelectorAll('.recipe-stats > div')].map((line) => line.textContent);
  return {
    extraText: lines.filter((line) => !native.includes(plain(line))).map((line) => line.trim()),
    missingText: texts.filter(
      (text) => !drawn.includes(plain(text)) && !otherTurns.has(plain(text).replaceAll(',', '')),
    ),
    overlaps: overlaps(),
  };
};

async function show(
  page: NativePage,
): Promise<{ record: string; likeness: number; unknownGoods: string[] } | undefined> {
  if (shown) await unmount(shown);
  shown = undefined;
  const handler = neiRegistry.handlers.find(
    (candidate) =>
      candidate.class === page.class &&
      candidate.name === page.tabName &&
      candidate.key === page.key,
  );
  if (!handler) return undefined;
  const view = handler.specialViewTypeId;
  let list = records.get(handler.id);
  if (!list) {
    records.clear();
    list = view
      ? repository.specialForAll('recipes', view)
      : repository.recipesInList({ key: handler.id, typeIds: handler.recipeTypeIds });
    records.set(handler.id, list);
  }
  let best: { record: SpecialRecord | Recipe; value: number } | undefined;
  for (const record of await list) {
    const value = likeness(page, record);
    if (!best || value > best.value) best = { record, value };
  }
  // Records keep NEI's order, so the place finds pages whose goods changed.
  const record = best?.value ? best.record : (await list)[page.page];
  if (!record) return undefined;
  const props = {
    resolve: (id: string) => repository.catalogEntriesById.get(id),
    navigate: () => {},
  };
  const scene =
    'payload' in record ? (record.payload as { nativeScene?: OreScene }).nativeScene : undefined;
  otherTurns = new Set(
    scene ? diagramTexts(scene).flatMap((texts) => (texts.size > 1 ? [...texts] : [])) : [],
  );
  const goods = [...goodsOf(record)].slice(0, 400);
  const entries = await Promise.all(goods.map((id) => repository.entryFor(id)));
  shown =
    'category' in record
      ? mount(SpecialCard, {
          target,
          props: {
            ...props,
            record,
            handler,
            viewType: viewTypes.find((type) => type.id === view),
            showAll: () => {},
          },
        })
      : mount(RecipeCard, { target, props: { ...props, recipe: record } });
  return {
    record: record.id,
    likeness: Number((best?.value ?? 0).toFixed(3)),
    unknownGoods: goods.filter((_, index) => !entries[index]),
  };
}

globalThis.showNeiPage = show;
document.body.dataset.ready = 'true';
