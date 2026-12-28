<script lang="ts">
  import { RecipeChainState } from './recipeChainState.svelte';
  import ChainRoute from './ChainRoute.svelte';
  import ItemIcon from '../items/ItemIcon.svelte';
  import Checkbox from '../ui/Checkbox.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import LoadingProgress from '../ui/LoadingProgress.svelte';
  import Pager from '../ui/Pager.svelte';
  import ProgressBar from '../ui/ProgressBar.svelte';
  import Select from '../ui/Select.svelte';
  import type { DatasetRepository } from '../dataset/dataset';
  import type { RecipeConstraints } from './recipeFinder';
  import type { RecipeView } from '../types';
  let {
    repository,
    constraints,
    navigate,
  }: {
    repository: DatasetRepository;
    constraints: RecipeConstraints;
    navigate: (id: string, view: RecipeView) => void;
  } = $props();
  let selectedRoutes = $state<Record<string, number>>({});
  const chain = new RecipeChainState({
    repository: () => repository,
    constraints: () => constraints,
    ingredientName: (id) => entries.get(id)?.name ?? 'Unknown ingredient',
  });
  $effect(() => {
    if (chain.loading && !chain.expanding) selectedRoutes = {};
  });
  const entries = $derived(new Map(repository.entries.map((entry) => [entry.id, entry])));
  const label = (id: string) => entries.get(id)?.name ?? id;
</script>

<section class="chain-view" aria-label="Recipe chain results">
  <div class="chain-options">
    <Checkbox bind:checked={chain.allowExtras}>Allow other ingredients</Checkbox>
    <div class="chain-depth">
      <span aria-hidden="true">Up to</span>
      <Select
        label="Maximum chain depth"
        bind:value={chain.maxDepth}
        options={[6, 12, 24, 32].map((depth) => ({ value: depth, label: `${depth} steps` }))}
      />
    </div>
  </div>
  <p class="chain-note">Amounts and machine tiers aren’t checked.</p>
  {#if chain.loading && !chain.expanding}
    <div class="chain-status"><LoadingProgress title="Finding a route…" /></div>
  {/if}
  {#if chain.error}
    <EmptyState
      error
      title="The search didn’t finish"
      text="Check your connection and try again."
      details={chain.error}
      retry={() => chain.retry()}
    />
  {/if}
  {#each chain.paths as path (path.targetId)}
    {@const target = entries.get(path.targetId)}
    {@const routeIndex = Math.min(
      selectedRoutes[path.targetId] ?? 0,
      Math.max(0, path.routes.length - 1),
    )}
    {@const route = path.routes[routeIndex] ?? path.recipes}
    {@const found = path.status === 'found' && route.length > 0}
    <section class="chain-route" aria-label={`Route to ${label(path.targetId)}`}>
      {#snippet header()}
        <h2>
          {#if target}<ItemIcon entry={target} size={40} />{/if}
          <span
            >{label(path.targetId)}{#if found}<small
                >{route.length} {route.length === 1 ? 'step' : 'steps'}</small
              >{/if}</span
          >
        </h2>
        {#if found}
          {#if path.farFetched}
            <p class="chain-note">
              Only far-fetched routes found. There may be no sensible way to do this.
            </p>
          {/if}
          <div class="route-choices">
            <!-- While looking for more, only routes whose recipes are here can open. -->
            <Pager
              page={routeIndex}
              pages={path.routes.length}
              label={`Alternative routes to ${label(path.targetId)}`}
              text={`Route ${routeIndex + 1} of ${path.routes.length}`}
              noun="route"
              previousDisabled={chain.routeLoading ||
                (chain.expanding && !path.routes[routeIndex - 1])}
              nextDisabled={chain.routeLoading || (chain.expanding && !path.routes[routeIndex + 1])}
              change={async (next) => {
                if (await chain.loadRoute(repository, path.targetId, next))
                  selectedRoutes[path.targetId] = next;
              }}
            />
            {#if chain.expanding}
              <button class="mc-button small" onclick={() => chain.cancelMore()}
                >Stop looking</button
              >
            {:else if path.limited && chain.routeLimit < 50}
              <button
                class="mc-button small"
                disabled={chain.loading}
                onclick={() => chain.searchMore()}>Find more</button
              >
            {/if}
          </div>
          <div class="chain-expanding" role="status">
            {#if chain.expanding}<ProgressBar thin label="Looking for more routes" />{/if}
          </div>
        {/if}
      {/snippet}
      {#if found}
        {#key route}
          <ChainRoute
            {header}
            recipes={route}
            references={[path.steps, ...(path.alternatives ?? [])][routeIndex]}
            inputs={constraints.inputs}
            targetId={path.targetId}
            {entries}
            {navigate}
            load={async (reference) => (await repository.chainRecipes([reference]))[0]!}
          />
        {/key}
      {:else}
        {@render header()}
        <div class="chain-empty">
          {#if path.status === 'found'}
            <EmptyState title="You already have this" text="It’s one of your inputs." />
          {:else if path.status === 'proof-limit'}
            <EmptyState
              title="This route is too long to show"
              text="Add something made along the way to your inputs."
            />
          {:else if path.status === 'search-limit' && chain.routeLimit < 50}
            <EmptyState
              title="No route yet"
              text="Nothing found so far. Keep looking, or add more of what you have."
            >
              {#if chain.expanding}
                <button class="mc-button" onclick={() => chain.cancelMore()}>Stop looking</button>
              {:else}
                <button class="mc-button" onclick={() => chain.searchMore()}>Keep looking</button>
              {/if}
            </EmptyState>
          {:else}
            <EmptyState
              title="No route found"
              text={`Allow more steps${chain.allowExtras ? '' : ' or other ingredients'}, or add more of what you have.`}
            />
          {/if}
        </div>
      {/if}
    </section>
  {/each}
</section>

<style>
  .chain-options {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 24px;
  }
  .chain-depth {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: var(--text-md);
  }
  .chain-note {
    margin: 10px 0 0;
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
  }
  .chain-route {
    margin-top: 22px;
    padding-top: 22px;
    border-top: 1px solid var(--color-border-subtle);
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 0;
    font: 400 18px/24px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  h2 span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  h2 small {
    display: block;
    color: var(--color-text-subtle);
    font: 400 var(--text-sm) / 16px var(--font-sans);
    text-shadow: none;
  }
  .route-choices {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 16px;
  }
  .chain-expanding {
    height: 6px;
    margin-top: 8px;
  }
</style>
