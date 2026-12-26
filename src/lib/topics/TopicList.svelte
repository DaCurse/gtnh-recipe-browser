<script lang="ts">
  import AppHeader from '../shell/AppHeader.svelte';
  import PrimaryNavigation from '../shell/PrimaryNavigation.svelte';
  import type { TopicLink } from './topicContent';
  import SearchField from '../ui/SearchField.svelte';
  import { GLOSSARY, groupLabel, listPath, TOPIC_GROUPS, type TopicGroup } from './topicGroups';

  /** A page that needs no app: the glossary, all topics of a group, or a topic that is gone. */
  let {
    group,
    heading,
    summary,
    links = [],
    letters = [],
    searchable,
  }: {
    group?: TopicGroup;
    heading: string;
    summary: string;
    links?: ReadonlyArray<TopicLink & { note?: string }>;
    letters?: ReadonlyArray<{ letter: string; topics: readonly TopicLink[] }>;
    searchable?: number;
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
    <nav aria-label="Glossary">
      <a
        class="mc-button small"
        class:active={!group}
        aria-current={group ? undefined : 'page'}
        href={GLOSSARY}>Glossary</a
      >
      {#each TOPIC_GROUPS as other (other)}
        <a
          class="mc-button small"
          class:active={other === group}
          aria-current={other === group && letters.length ? 'page' : undefined}
          href={listPath(other)}>{groupLabel(other)}</a
        >
      {/each}
    </nav>
    <h1>{heading}</h1>
    <p>{summary}</p>
    {#if searchable}
      <p>
        This is a selection. The app has all {searchable.toLocaleString('en-US')} items and fluids:
      </p>
      <form action="./" role="search">
        <input type="hidden" name="page" value="items" />
        <SearchField
          value=""
          name="search"
          label="Search all items"
          placeholder="Search all items"
        />
        <button class="mc-button">Search</button>
      </form>
    {/if}
    {#each links as { name, href, note } (href)}<p>
        <a {href}>{name}</a>{#if note}<br />{note}{/if}
      </p>{/each}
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
