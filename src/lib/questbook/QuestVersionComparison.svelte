<script lang="ts">
  import VersionComparison from '../comparison/VersionComparison.svelte';
  import QuestIcon from './QuestIcon.svelte';
  import QuestText from './QuestText.svelte';
  import QuestTooltip from './QuestTooltip.svelte';
  import { loadQuestbook, questVersions, type QuestRepository } from './repository';
  import type { Quest } from './types';

  let { id, repository }: { id: string; repository: QuestRepository } = $props();

  async function loadVersions() {
    const index = await questVersions();
    return index.value.versions.map((version) => ({ id: version.version, label: version.version }));
  }

  async function loadEntry(
    targetVersion: string,
    signal: AbortSignal,
    report: (percent: number) => void,
  ) {
    let source = repository;
    if (targetVersion !== repository.version) {
      const index = await questVersions();
      const version = index.value.versions.find((version) => version.version === targetVersion);
      if (!version) throw new Error('Questbook version unavailable');
      signal.throwIfAborted();
      source = await loadQuestbook(version, index.url, report, false);
    }
    signal.throwIfAborted();
    const quest = source.quests.get(id);
    return quest ? { quest, source } : undefined;
  }
</script>

<VersionComparison
  subject="quest"
  current={{ id: repository.version, label: repository.version }}
  {loadVersions}
  {loadEntry}
>
  {#snippet preview({ quest, source }: { quest: Quest; source: QuestRepository })}
    <QuestIcon entry={source.items.get(quest.icon.goodsId)} entries={source.items} size={48} />
    <QuestTooltip {quest} repository={source} />
    {#if quest.description}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (Make long descriptions keyboard-scrollable.) -->
      <div class="description" role="region" tabindex="0" aria-label="Quest description">
        <QuestText
          text={quest.description}
          questName={(id) => source.quests.get(id)?.name}
          images={source.pack.images}
        />
      </div>
    {/if}
  {/snippet}
</VersionComparison>

<style>
  .description {
    max-height: 40dvh;
    overflow: auto;
    margin-top: 12px;
  }
</style>
