<script lang="ts">
  import AppHeader from '../shell/AppHeader.svelte';
  import PrimaryNavigation from '../shell/PrimaryNavigation.svelte';
  import type { TopicLink } from './topicContent';
  import { groupLabel, TOPIC_GROUPS, type TopicGroup } from './topicGroups';

  /** A page that needs no app: all topics of a group, or a topic that is gone. */
  let {
    group,
    heading,
    summary,
    links = [],
    letters = [],
  }: {
    group: TopicGroup;
    heading: string;
    summary: string;
    links?: readonly TopicLink[];
    letters?: ReadonlyArray<{ letter: string; topics: readonly TopicLink[] }>;
  } = $props();
  const noop = () => {};
</script>

<div class="app-shell">
  <AppHeader datasetVersion="" datasetUpdateAvailable={false} shellUpdating={false} showHome={noop}>
    {#snippet navigation()}
      <PrimaryNavigation
        screen="landing"
        itemsHref="./?page=items"
        finderHref="./?page=finder"
        questsHref="./?page=quests"
        openItems={noop}
        openFinder={noop}
        openQuests={noop}
      />
    {/snippet}
  </AppHeader>
  <main class="topic-list">
    <nav aria-label="Groups">
      {#each TOPIC_GROUPS as other (other)}
        <a
          class="mc-button small"
          class:active={other === group}
          aria-current={other === group && letters.length ? 'page' : undefined}
          href={`${other}/`}>{groupLabel(other)}</a
        >
      {/each}
    </nav>
    <h1>{heading}</h1>
    <p>{summary}</p>
    {#each links as { name, href } (href)}<p><a {href}>{name}</a></p>{/each}
    {#each letters as { letter, topics } (letter)}
      <section>
        <h2>{letter}</h2>
        <ul>
          {#each topics as { name, href } (href)}<li><a {href}>{name}</a></li>{/each}
        </ul>
      </section>
    {/each}
  </main>
</div>
