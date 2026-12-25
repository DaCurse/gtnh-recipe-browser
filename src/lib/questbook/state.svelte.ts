import { trackEvent } from '../analytics';
import { loadFailure } from '../dataset/loadDiagnostics';
import { questAnalyticsProperties } from './analytics';
import { loadQuestbook, questVersions, type QuestRepository } from './repository';
import type { QuestChapter, QuestPlacement, QuestVersion } from './types';
import { questLinkId, questUrlId } from './types';
import { clearItemTouch, itemTouchState } from '../items/itemTouch.svelte';

function questbookUrl(base: string | URL): URL {
  const url = new URL(base);
  const version = url.searchParams.get('version');
  url.search = '';
  if (version) url.searchParams.set('version', version);
  url.searchParams.set('page', 'quests');
  return url;
}
interface QuestCamera {
  x: number;
  y: number;
  zoom: number;
}
const SECRETS_KEY = 'gtnh-quest-secrets';
function rememberedSecrets(): boolean {
  try {
    return localStorage.getItem(SECRETS_KEY) === 'shown';
  } catch {
    return false;
  }
}
class QuestbookState {
  repository = $state.raw<QuestRepository>();
  status = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
  progress = $state(0);
  error = $state('');
  version = $state('');
  chapterId = $state('');
  questId = $state('');
  query = $state('');
  focusRequest = $state<{ id: string; chapterId: string; sequence: number }>();
  private focusSequence = 0;
  /** Secret quests stay off the maps until the player asks for them. */
  showSecrets = $state(rememberedSecrets());
  searchLimit = $state(60);
  readonly cameras = new Map<string, QuestCamera>();
  private generation = 0;
  preferredVersion(versions: readonly QuestVersion[], recipeVersion: string, selected?: string) {
    let remembered = '';
    try {
      remembered = localStorage.getItem('gtnh-quest-version') ?? '';
    } catch {
      /* Optional preference. */
    }
    const requested = new URL(location.href).searchParams.get('quest-version');
    for (const candidate of [selected, requested, remembered, recipeVersion]) {
      const match = versions.find((version) => version.version === candidate);
      if (match) return match;
    }
    return versions[0];
  }
  restore(params: URLSearchParams): void {
    this.questId = questLinkId(params.get('quest') ?? '') ?? '';
    this.chapterId =
      questLinkId(params.get('chapter') ?? '') ??
      this.repository?.memberships.get(this.questId)?.[0]?.id ??
      this.repository?.pack.chapters[0]?.id ??
      '';
    this.query = params.get('quest-search') ?? '';
  }
  async load(recipeVersion: string, selected?: string): Promise<boolean | undefined> {
    if (
      (this.status === 'loading' && !selected) ||
      (this.status === 'ready' && (!selected || selected === this.version))
    )
      return;
    const generation = ++this.generation;
    const started = performance.now();
    this.status = 'loading';
    this.progress = 0;
    this.error = '';
    try {
      const index = await questVersions();
      const version = this.preferredVersion(index.value.versions, recipeVersion, selected);
      if (!version) throw new Error('No questbook datasets are available');
      const repository = await loadQuestbook(version, index.url, (percent) => {
        if (generation === this.generation) this.progress = percent;
      });
      if (generation !== this.generation) return;
      this.repository = repository;
      this.version = version.version;
      if (!repository.chapters.has(this.chapterId))
        this.chapterId =
          repository.memberships.get(this.questId)?.[0]?.id ??
          repository.pack.chapters[0]?.id ??
          '';
      this.status = 'ready';
      this.progress = 100;
      trackEvent('questbook_loaded', {
        quest_version: this.version,
        duration_ms: Math.round(performance.now() - started),
        quest_count: repository.pack.quests.length,
        chapter_count: repository.pack.chapters.length,
      });
      try {
        localStorage.setItem('gtnh-quest-version', version.version);
      } catch {
        /* Optional preference. */
      }
      return true;
    } catch (error) {
      if (generation === this.generation) {
        trackEvent('questbook_load_failed', {
          duration_ms: Math.round(performance.now() - started),
          ...loadFailure(error),
        });
        this.error = error instanceof Error ? error.message : String(error);
        this.status = 'error';
      }
    }
  }
  url(base: string | URL): URL {
    const url = questbookUrl(base);
    if (this.version) url.searchParams.set('quest-version', this.version);
    if (this.chapterId) url.searchParams.set('chapter', questUrlId(this.chapterId));
    if (this.questId) url.searchParams.set('quest', questUrlId(this.questId));
    if (this.query) url.searchParams.set('quest-search', this.query);
    return url;
  }
  private write(replace = false, returnTo?: string): void {
    clearItemTouch();
    itemTouchState.menu = undefined;
    const url = this.url(location.href);
    if (url.href === location.href) return;
    if (replace) history.replaceState(null, '', url);
    else history.pushState(returnTo ? { questReturnTo: returnTo } : null, '', url);
  }
  toggleSecrets(): void {
    this.showSecrets = !this.showSecrets;
    trackEvent('quest_secrets_toggled', { shown: this.showSecrets });
    try {
      localStorage.setItem(SECRETS_KEY, this.showSecrets ? 'shown' : 'hidden');
    } catch {
      /* Optional preference. */
    }
  }
  /** The quests a chapter's map shows now. */
  shownQuests(chapter: QuestChapter): QuestPlacement[] {
    return this.showSecrets
      ? chapter.quests
      : chapter.quests.filter(({ id }) => !this.repository?.quests.get(id)?.secret);
  }
  chapter(id: string): void {
    this.chapterId = id;
    this.questId = '';
    this.query = '';
    this.write();
  }
  locate(id: string): void {
    const chapters = this.repository?.memberships.get(id);
    const chapter = chapters?.find((chapter) => chapter.id === this.chapterId) ?? chapters?.[0];
    const quest = this.repository?.quests.get(id);
    if (!chapter || !quest || !this.repository) return;
    this.chapterId = chapter.id;
    this.questId = '';
    this.query = '';
    // Asking for a secret quest on the map has to show it.
    if (quest.secret) this.showSecrets = true;
    this.focusRequest = { id, chapterId: chapter.id, sequence: ++this.focusSequence };
    trackEvent('quest_located', questAnalyticsProperties(quest, this.repository, chapter.id));
    this.write();
  }
  open(id: string): void {
    if (!this.repository?.quests.has(id)) return;
    const returnTo = location.href;
    this.questId = id;
    if (!this.repository.chapters.get(this.chapterId)?.quests.some((quest) => quest.id === id))
      this.chapterId = this.repository.memberships.get(id)?.[0]?.id ?? this.chapterId;
    this.write(false, returnTo);
  }
  back(): void {
    const returnTo = history.state?.questReturnTo;
    if (typeof returnTo === 'string' && new URL(returnTo, location.href).origin === location.origin)
      history.back();
    else {
      this.questId = '';
      this.write(true);
    }
  }
  search(query: string): void {
    this.query = query;
    this.questId = '';
    this.searchLimit = 60;
    this.write(true);
  }
  async selectVersion(version: string, recipeVersion: string, previous: string): Promise<void> {
    if (this.status === 'ready' && version === this.version) return;
    this.questId = '';
    this.chapterId = '';
    this.query = '';
    this.cameras.clear();
    const viewingQuests = new URL(location.href).searchParams.get('page') === 'quests';
    if (!(await this.load(recipeVersion, version))) return;
    if (previous !== this.version)
      trackEvent('quest_version_changed', {
        previous_version: previous,
        quest_version: this.version,
      });
    if (viewingQuests) this.write();
  }
}
export const questbook = new QuestbookState();
