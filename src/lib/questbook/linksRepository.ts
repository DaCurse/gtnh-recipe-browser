import { decode } from '@msgpack/msgpack';
import { assetDigest } from '../dataset/integrity';
import { decompress, fetchJsonNetworkFirst, fetchVerified } from '../dataset/datasetAssets';
import type { CatalogEntry, RecipeView } from '../types';
import type { SpecialRecord, SpecialRepository, SpecialViewType } from '../special/specialData';
import type { Quest } from './types';
import type {
  QuestGoods,
  QuestItemRelations,
  QuestLinksData,
  QuestLinksVersions,
  QuestPreviewRepository,
} from './linksTypes';
import { plainQuestText } from './text';

export class QuestLinksRepository implements SpecialRepository, QuestPreviewRepository {
  readonly quests: ReadonlyMap<string, Quest>;
  readonly items: Map<string, CatalogEntry>;
  readonly specialViewTypes: SpecialViewType[];
  private readonly relations = new Map<string, QuestItemRelations>();
  private readonly loads = new Map<string, Promise<void>>();
  private goods?: Promise<QuestGoods>;
  private targets: Record<string, string> = {};
  constructor(
    readonly data: QuestLinksData,
    private readonly indexUrl: string,
  ) {
    this.quests = new Map(data.quests.map((quest) => [quest.id, quest]));
    this.items = new Map();
    this.addItems(data.items);
    this.specialViewTypes = [
      { id: 'quests', label: 'Quests', category: 'quest', iconId: data.bookId, order: 110 },
    ];
  }
  private addItems(entries: readonly CatalogEntry[]): void {
    const root = new URL('../', this.indexUrl);
    for (const entry of entries)
      this.items.set(entry.id, {
        ...entry,
        icon: entry.icon ? { ...entry.icon, url: new URL(entry.icon.url, root).href } : undefined,
      });
  }
  /** The listed item to open for a stack only the questbook has. */
  destination(id: string): string {
    return this.targets[id] ?? id;
  }
  private async loadGoods(): Promise<QuestGoods | undefined> {
    const descriptor = this.data.goods;
    if (!descriptor) return undefined;
    this.goods ??= fetchVerified(descriptor, this.indexUrl).then(async (bytes) => {
      const goods = decode(await decompress(bytes)) as QuestGoods;
      this.addItems(goods.items);
      this.targets = goods.targets;
      return goods;
    });
    try {
      return await this.goods;
    } catch (error) {
      this.goods = undefined;
      throw error;
    }
  }
  get version(): string {
    return this.data.version;
  }
  chaptersForQuest(id: string): readonly { id: string; name: string }[] {
    return this.data.chapters[id] ?? [];
  }
  async prepare(id: string): Promise<void> {
    const prefix = assetDigest(new TextEncoder().encode(id))[0]!;
    const descriptor = this.data.buckets[prefix];
    if (!descriptor) return;
    let pending = this.loads.get(prefix);
    if (!pending) {
      pending = fetchVerified(descriptor, this.indexUrl).then(async (bytes) => {
        const rows = decode(await decompress(bytes)) as Record<string, QuestItemRelations>;
        for (const [key, row] of Object.entries(rows)) this.relations.set(key, row);
      });
      this.loads.set(prefix, pending);
      void pending.catch(() => this.loads.delete(prefix));
    }
    await pending;
  }
  countFor(id: string, view: RecipeView): number {
    return view === 'machineUsages' ? 0 : (this.relations.get(id)?.[view].length ?? 0);
  }
  private async records(
    ids: readonly string[],
    view: RecipeView,
    relations?: QuestItemRelations,
  ): Promise<SpecialRecord[]> {
    const goods = await this.loadGoods();
    return ids.map((id) => {
      const quest = this.quests.get(id);
      if (!quest) throw new Error(`Unknown linked quest ${id}`);
      const chapters = this.data.chapters[id] ?? [];
      return {
        id: `quest:${id}`,
        category: 'quest',
        title: plainQuestText(quest.name),
        subtitle: [
          ...chapters.map((chapter) => plainQuestText(chapter.name)),
          ...(quest.secret ? ['Secret quest'] : []),
        ].join(' · '),
        searchText: plainQuestText(
          [quest.name, ...chapters.map((chapter) => chapter.name)].join(' '),
        ),
        inputs: goods?.quests[id]?.needs ?? relations?.goods?.[id]?.usages ?? [],
        outputs: goods?.quests[id]?.gives ?? relations?.goods?.[id]?.recipes ?? [],
        payload: { questId: id, view },
      };
    });
  }
  async specialFor(id: string, view: RecipeView): Promise<SpecialRecord[]> {
    if (view === 'machineUsages') return [];
    await this.prepare(id);
    return this.records(this.relations.get(id)?.[view] ?? [], view, this.relations.get(id));
  }
  async specialForAll(view: RecipeView): Promise<SpecialRecord[]> {
    return view === 'machineUsages' ? [] : this.records(this.data.all[view], view);
  }
}

const loads = new Map<string, Promise<QuestLinksRepository | undefined>>();
export function loadQuestLinks(datasetId: string): Promise<QuestLinksRepository | undefined> {
  let pending = loads.get(datasetId);
  if (!pending) {
    const url = new URL(`${import.meta.env.BASE_URL}quests/links-versions.json`, location.href)
      .href;
    pending = fetchJsonNetworkFirst(url, 'quest-links-versions', 400).then(async (result) => {
      const versions = result.value as QuestLinksVersions;
      if (versions.schemaVersion !== 1) throw new Error('Invalid quest links version index');
      const version = versions.versions.find((version) => version.recipeDatasetId === datasetId);
      if (!version) return undefined;
      const data = decode(
        await decompress(await fetchVerified(version.root, url)),
      ) as QuestLinksData;
      if (data.schemaVersion !== 1 || data.recipeDatasetId !== datasetId)
        throw new Error('Quest links dataset mismatch');
      return new QuestLinksRepository(data, url);
    });
    loads.set(datasetId, pending);
    void pending.catch(() => loads.delete(datasetId));
  }
  return pending;
}
