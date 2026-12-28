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
  import type { ChainSource } from './chainSources';
  import type { ChainWay } from './recipeChainSources';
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
  const inputs = $derived(constraints.inputs.length ? constraints.inputs : [chain.start]);
  const PLACES = 4;
  /** Where a player gets what the world gives, as a sentence. */
  const whereabouts = ({ places, small, meteors, asteroid }: ChainSource) => {
    if (meteors) return `Falls with a meteor that takes ${label(meteors[0]!)}.`;
    if (asteroid) return 'Comes from asteroids, with Space Mining.';
    if (!places.length) return 'Found in the world.';
    const found = small ? 'Found only as small ore in' : 'Found in';
    return places.length > PLACES + 1
      ? `${found} ${places.slice(0, PLACES).map(label).join(', ')} and ${places.length - PLACES} more.`
      : `${found} ${places.map(label).join(', ')}.`;
  };
  const start = $derived(
    chain.ways.flatMap(({ sources }) => sources).find(({ id }) => id === chain.start),
  );
  const isOre = ({ id, places, meteors, asteroid }: ChainSource) =>
    id.startsWith('i:') && (places.length > 0 || meteors || asteroid);
  const wayTitle = ({ through, sources }: ChainWay) =>
    through
      ? `Through ${label(through)}`
      : sources.every(isOre)
        ? 'Straight from the ore'
        : 'Directly';
  /** How many sources of a way show before the rest is asked for. */
  const SHOWN = 4;
  let unfolded = $state.raw<readonly ChainWay[]>([]);
  const shown = (way: ChainWay) =>
    unfolded.includes(way) || way.sources.length <= SHOWN + 1
      ? way.sources
      : way.sources.filter(({ id }, index) => index < SHOWN || id === chain.start);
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
  {#if chain.found && !chain.loading && !chain.ways.length}
    <EmptyState title="No need to make this" text={whereabouts(chain.found)} />
  {:else if !constraints.inputs.length && !chain.loading && !chain.error && !chain.ways.length}
    <EmptyState title="No source found" text="Allow more steps, or add an input you have." />
  {/if}
  {#if chain.ways.length}
    <section class="chain-sources" aria-labelledby="chain-sources-title">
      <h2 id="chain-sources-title">Comes from</h2>
      {#each chain.ways as way (way)}
        {#if chain.ways.length > 1 || way.through}<h3>{wayTitle(way)}</h3>{/if}
        <div class="source-choices">
          {#each shown(way) as source (source.id)}
            {@const entry = entries.get(source.id)}
            <button
              class="mc-button small wrap"
              aria-pressed={source.id === chain.start}
              onclick={() => chain.startWith(source.id)}
            >
              {#if entry}<ItemIcon {entry} size={32} />{/if}
              {label(source.id)}
            </button>
          {/each}
          {#if shown(way).length < way.sources.length}
            <button class="mc-button small" onclick={() => (unfolded = [...unfolded, way])}>
              {way.sources.length - shown(way).length} more
            </button>
          {/if}
        </div>
        {#if start && way.sources.includes(start) && (start.places.length || start.meteors || start.asteroid)}
          <p class="chain-note">{whereabouts(start)}</p>
        {/if}
      {/each}
      {#if chain.found}
        <p class="chain-note">
          You can also get {label(chain.found.id)} as it is. {whereabouts(chain.found)}
        </p>
      {/if}
    </section>
  {/if}
  {#if chain.loading && !chain.expanding}
    <div class="chain-status">
      <LoadingProgress
        title={constraints.inputs.length || chain.start ? 'Finding a route…' : 'Finding sources…'}
      />
    </div>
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
            {inputs}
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
  .chain-sources {
    margin-top: 22px;
  }
  h3 {
    margin: 14px 0 0;
    color: var(--color-text-muted);
    font: 400 var(--text-sm) / 16px var(--font-sans);
  }
  .source-choices {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 6px;
  }
  @media (max-width: 520px) {
    .source-choices {
      display: grid;
      grid-template-columns: 1fr 1fr;
    }
  }
  .source-choices .mc-button {
    display: flex;
    align-items: center;
    gap: 8px;
    text-align: left;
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
