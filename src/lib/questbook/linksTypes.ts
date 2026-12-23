import type { AssetDescriptor, CatalogEntry } from '../types';
import type { SpecialGoods } from '../special/specialData';
import type { Quest, QuestChapter } from './types';

export interface QuestPreviewRepository {
  readonly version: string;
  chaptersForQuest(id: string): readonly Pick<QuestChapter, 'id' | 'name'>[];
  readonly quests: ReadonlyMap<string, Quest>;
  readonly items: ReadonlyMap<string, CatalogEntry>;
}
export interface QuestItemRelations {
  recipes: string[];
  usages: string[];
  /** Only this item's stacks. Links from before `QuestGoods` have nothing else to show. */
  goods?: Record<string, { recipes: SpecialGoods[]; usages: SpecialGoods[] }>;
}
/** What every quest needs and gives, loaded when a Quests tab opens. */
export interface QuestGoods {
  quests: Record<string, { needs: SpecialGoods[]; gives: SpecialGoods[] }>;
  /** Stacks the recipe dataset doesn't list, and the listed item each one opens. */
  items: CatalogEntry[];
  targets: Record<string, string>;
}
export interface QuestLinksData {
  schemaVersion: 1;
  version: string;
  recipeDatasetId: string;
  bookId: string;
  quests: Quest[];
  items: CatalogEntry[];
  chapters: Record<string, { id: string; name: string }[]>;
  buckets: Record<string, AssetDescriptor>;
  goods?: AssetDescriptor;
  all: QuestItemRelations;
}
export interface QuestLinksVersions {
  schemaVersion: 1;
  versions: Array<{ recipeDatasetId: string; version: string; root: AssetDescriptor }>;
}
