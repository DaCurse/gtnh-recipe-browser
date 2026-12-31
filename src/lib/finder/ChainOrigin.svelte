<script lang="ts">
  import Pager from '../ui/Pager.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import LoadingProgress from '../ui/LoadingProgress.svelte';
  import SpecialCard from '../special/SpecialCard.svelte';
  import type { DatasetRepository } from '../dataset/dataset';
  import type { Aside, SourcePage } from './chainSources';
  import type { CatalogEntry, RecipeView } from '../types';
  /** Shows where something is found on NEI's own pages, such as its ore veins. */
  let {
    repository,
    pages,
    aside,
    name,
    entries,
    navigate,
  }: {
    repository: DatasetRepository;
    pages: readonly SourcePage[];
    /** What the pages are about, if that is no place. */
    aside?: Aside;
    name: string;
    entries: ReadonlyMap<string, CatalogEntry>;
    navigate: (id: string, view: RecipeView) => void;
  } = $props();
  const NOUNS: Partial<Record<Aside, string>> = {
    bees: 'bee',
    crops: 'crop',
    mobs: 'mob',
    trades: 'trade',
  };
  let index = $state(0);
  let attempt = $state(0);
  const page = $derived(pages[index]!);
  const record = $derived.by(async () => {
    void attempt;
    const [found] = await repository.specialPages(page.viewType, [page.id]);
    if (!found) throw new Error(`${page.id} is missing`);
    return found;
  });
</script>

{#if pages.length > 1}
  <div class="origin-pages">
    <Pager
      page={index}
      pages={pages.length}
      label={`Places to find ${name}`}
      noun={(aside && NOUNS[aside]) ?? 'place'}
      change={(next) => (index = next)}
    />
  </div>
{/if}
<div class="origin">
  {#await record}
    <LoadingProgress title="Loading…" />
  {:then record}
    <SpecialCard
      {record}
      handler={repository.neiRegistry.handlerForSpecialView(page.viewType)}
      viewType={repository.specialViewTypes.find(({ id }) => id === page.viewType)}
      resolve={(id) => entries.get(id)}
      {navigate}
    />
  {:catch error}
    <EmptyState
      error
      title="This page didn’t load"
      text="Check your connection and try again."
      details={String(error)}
      retry={() => (attempt += 1)}
    />
  {/await}
</div>

<style>
  .origin-pages {
    display: flex;
    margin-bottom: 12px;
  }
  /* Keeps the steps below in place while the page loads. */
  .origin {
    min-height: 200px;
  }
</style>
