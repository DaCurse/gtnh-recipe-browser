import { mount, unmount } from 'svelte';
import '../../../src/app.css';
import '../../../src/mc-controls.css';
import { DatasetRepository } from '../../../src/lib/dataset/dataset';
import RecipeCard from '../../../src/lib/recipes/RecipeCard.svelte';
import SpecialCard from '../../../src/lib/special/SpecialCard.svelte';
import type { NeiPage } from '../../../src/lib/special/neiPage';
import type { SpecialRecord } from '../../../src/lib/special/specialData';
import type { Recipe } from '../../../src/lib/types';

declare global {
  var showNeiPage: typeof show;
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

function goodsOf(record: SpecialRecord | Recipe): Set<string> {
  if (!('category' in record))
    return new Set(
      [...record.inputs, ...record.outputs].flatMap((io) => io.alternatives ?? [io.id]),
    );
  return new Set(record.goodsIds);
}

/** The share of goods both have. Text decides between pages with the same goods. */
function likeness(page: NativePage, record: SpecialRecord | Recipe): number {
  const payload = 'payload' in record ? (record.payload as Partial<NeiPage>) : {};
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

async function show(page: NativePage): Promise<{ record: string; likeness: number } | undefined> {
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
      : repository.recipesForHandler(handler.id, Infinity);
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
  await Promise.all([...goodsOf(record)].slice(0, 400).map((id) => repository.entryFor(id)));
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
  return { record: record.id, likeness: Number((best?.value ?? 0).toFixed(3)) };
}

globalThis.showNeiPage = show;
document.body.dataset.ready = 'true';
