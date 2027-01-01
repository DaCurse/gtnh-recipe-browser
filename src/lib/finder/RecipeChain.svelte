<script lang="ts">
  import { RecipeChainState } from './recipeChainState.svelte';
  import ChoiceRow from './ChoiceRow.svelte';
  import ChainOrigin from './ChainOrigin.svelte';
  import ChainRoute from './ChainRoute.svelte';
  import ItemActionRow from '../items/ItemActionRow.svelte';
  import ItemIcon from '../items/ItemIcon.svelte';
  import WayIcon from './WayIcon.svelte';
  import Checkbox from '../ui/Checkbox.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import InfoTip from '../ui/InfoTip.svelte';
  import LoadingProgress from '../ui/LoadingProgress.svelte';
  import Pager from '../ui/Pager.svelte';
  import ProgressBar from '../ui/ProgressBar.svelte';
  import Select from '../ui/Select.svelte';
  import type { DatasetRepository } from '../dataset/dataset';
  import { COLLECTED, type ChainSource } from './chainSources';
  import type { ChainWay } from './chainSourceWays';
  import type { RecipeConstraints } from './recipeFinder';
  import type { RecipeView } from '../types';
  let {
    repository,
    constraints,
    navigate,
    make,
    follow,
  }: {
    repository: DatasetRepository;
    constraints: RecipeConstraints;
    navigate: (id: string, view: RecipeView) => void;
    /** Starts over with an item as the only output. */
    make: (id: string) => void;
    /** Starts over with an item between whatever makes it and one of the outputs. */
    follow: (id: string, output: string) => void;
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
  const entries = $derived(repository.catalogEntriesById);
  const label = (id: string) => entries.get(id)?.name ?? id;
  const inputs = $derived(
    constraints.inputs.length ? constraints.inputs : [chain.source?.id ?? ''],
  );
  /** What to try if there is no way through what the person asked for. */
  const missed = $derived(constraints.through ? `go without ${label(constraints.through)}, ` : '');
  /** The machine that takes a source out of the air. */
  const collector = ({ id }: ChainSource) => entries.get(COLLECTED.get(id)?.machine ?? '');
  const paged = (source: ChainSource) => !!source.pages?.length || !!collector(source);
  const PLACES = 4;
  /** Where a source is found, as the text before and after its name and the names that follow. */
  const whereabouts = ({ places, small, meteors, asteroid, drop }: ChainSource) => {
    if (asteroid) return { before: 'Asteroids have' };
    if (drop) return { before: 'Mobs drop' };
    if (!places.length)
      return meteors && { after: 'falls with a meteor that takes', links: meteors.slice(0, 1) };
    const all = places.length <= PLACES + 1;
    return {
      after: small ? 'is found only as small ore in' : 'is found in',
      links: all ? places : places.slice(0, PLACES),
      more: all ? 0 : places.length - PLACES,
    };
  };
  const uid = $props.id();
  const machineOf = (typeId?: string) => (typeId ? repository.machineOf(typeId) : undefined);
  /** What the machine on a button takes, for who wonders about it. */
  const hint = ({ from, machine }: ChainWay) =>
    [machineOf(machine)?.name, from && `from ${label(from)}`].filter(Boolean).join(' ');
  /** How many choices show before the rest is asked for. */
  const SHOWN = 6;
  /** The ways or the sources of one that the person wants to see all of. */
  let unfolded = $state.raw<readonly object[]>([]);
  const shown = <Choice extends object>(all: readonly Choice[], chosen?: Choice) => {
    if (unfolded.includes(all[0]!) || all.length <= SHOWN + 1) return all;
    return all.filter((choice, index) => index < SHOWN || choice === chosen);
  };
  /** Whether a way goes by what it is made from, as its source has others or more ways. */
  const byMaterial = ({ from, sources }: ChainWay) =>
    !!from &&
    (sources.length > 1 ||
      chain.ways.filter((other) => other.sources.some(({ id }) => id === sources[0]!.id)).length >
        1);
  const way = $derived(chain.ways.find(({ sources }) => sources.includes(chain.source!)));
</script>

{#snippet where(source: ChainSource)}
  {@const place = whereabouts(source)}
  {#if place}
    <p class="where">
      {#if place.before}{place.before}
        <button class="link" onclick={() => navigate(source.id, 'recipes')}
          >{label(source.id)}</button
        >{:else}{label(source.id)}
        {place.after}
        {#each place.links as id, index (id)}{index ? ', ' : ''}<button
            class="link"
            onclick={() => navigate(id, 'recipes')}>{label(id)}</button
          >{/each}{/if}{#if place.more}{` and ${place.more} more`}{/if}.
    </p>
  {/if}
{/snippet}
{#snippet more(all: readonly object[], some: readonly object[])}
  {#if some.length < all.length}
    <button class="mc-button small" onclick={() => (unfolded = [...unfolded, all[0]!])}>
      {all.length - some.length} more
    </button>
  {/if}
{/snippet}
{#snippet page(source: ChainSource)}
  {@const machine = collector(source)}
  {#if machine}
    <div class="collector">
      <ItemActionRow
        entry={machine}
        note={source.places[0]
          ? `Collects ${label(source.id)} in the ${label(source.places[0]).replace(/^The /, '')}`
          : `Turns most items into ${label(source.id)}`}
        actions={[{ label: 'Recipes', run: () => navigate(machine.id, 'recipes') }]}
      />
    </div>
  {:else}
    {#key source}
      <ChainOrigin
        {repository}
        pages={source.pages!}
        aside={source.aside ?? (source.drop && 'mobs')}
        name={label(source.id)}
        {entries}
        {navigate}
      />
    {/key}
  {/if}
{/snippet}

<section class="chain-view" aria-label="Recipe chain results">
  <div class="chain-options">
    <!-- A way through something nearly always takes more than the inputs. -->
    {#if !constraints.through}
      <Checkbox bind:checked={chain.allowExtras}>Allow other ingredients</Checkbox>
    {/if}
    <div class="chain-depth">
      <span aria-hidden="true">Up to</span>
      <Select
        label="Maximum chain depth"
        bind:value={chain.maxDepth}
        options={[6, 12, 24, 32].map((depth) => ({ value: depth, label: `${depth} steps` }))}
      />
    </div>
  </div>
  {#if chain.found && !chain.loading && !chain.ways.length}
    <EmptyState title="No need to make this" />
    {#if paged(chain.found)}
      <div class="found-page">{@render page(chain.found)}</div>
    {:else}
      <div class="found">{@render where(chain.found)}</div>
    {/if}
  {:else if !constraints.inputs.length && !chain.loading && !chain.error && !chain.ways.length}
    <EmptyState
      title="No source found"
      text={`Allow more steps, ${missed}or add an input you have.`}
    />
  {/if}
  {#if chain.ways.length}
    {@const { to } = chain.ways[0]!}
    <section class="chain-sources" aria-labelledby="chain-sources-title">
      <h2 id="chain-sources-title">{to ? `${label(to)} is made from` : 'Made from'}</h2>
      {#if !to && chain.found && !chain.ways.some(({ mobs }) => mobs)}{@render where(
          chain.found,
        )}{/if}
      <ChoiceRow labelledby="chain-sources-title">
        {@const ways = shown(chain.ways, way)}
        {#each ways as other (other)}
          <!-- Sources that meet on the way have one button, and more of them show below it. -->
          {@const id = other.collector ?? (byMaterial(other) ? other.from! : other.sources[0]!.id)}
          {@const maker = machineOf(other.maker)}
          <button
            class="mc-button small wrap"
            title={maker ? undefined : other.machine && hint(other)}
            aria-pressed={other === way}
            onclick={() => other !== way && chain.startWith(other.sources[0]!, 'ways')}
          >
            {#if maker}
              <WayIcon machine={maker.icon} />
            {:else}
              <WayIcon entry={entries.get(id)} machine={machineOf(other.machine)?.icon} />
            {/if}
            <span>{maker?.name ?? (other.mobs ? 'Mobs' : label(id))}</span>
          </button>
        {/each}
        {@render more(chain.ways, ways)}
      </ChoiceRow>
      {#if way?.from && byMaterial(way)}
        {@const sources = shown(way.sources, chain.source)}
        <h3 id="chain-from-title">{label(way.from)} is made from</h3>
        <ChoiceRow labelledby="chain-from-title">
          {#each sources as source (source.id)}
            {@const entry = entries.get(source.id)}
            <button
              class="mc-button small wrap"
              aria-pressed={source === chain.source}
              onclick={() => chain.startWith(source, 'sources')}
            >
              {#if entry}<ItemIcon {entry} size={32} />{/if}
              <span>{label(source.id)}</span>
            </button>
          {/each}
          {@render more(way.sources, sources)}
        </ChoiceRow>
      {/if}
      {#if chain.source && !paged(chain.source)}{@render where(chain.source)}{/if}
    </section>
  {/if}
  {#if chain.loading && !chain.expanding}
    <div class="chain-status">
      <LoadingProgress
        title={constraints.inputs.length || chain.source ? 'Finding a route…' : 'Finding sources…'}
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
  {#each chain.paths as path, position (path.targetId)}
    {@const target = entries.get(path.targetId)}
    {@const routeIndex = Math.min(
      selectedRoutes[path.targetId] ?? 0,
      Math.max(0, path.routes.length - 1),
    )}
    {@const route = path.routes[routeIndex] ?? path.recipes}
    <!-- What a machine gathers from another planet takes no steps, only a look at where it is. -->
    {@const gathered = !!way?.collector && !way.to}
    {@const found = path.status === 'found' && (route.length > 0 || gathered)}
    {@const methods = path.methods ?? []}
    {@const method = methods.find(({ routes }) => routes.includes(routeIndex))}
    {@const variations = method?.routes ?? path.routes.map((_, index) => index)}
    {@const variation = variations.indexOf(routeIndex)}
    {@const open = async (next: number, picked: 'route' | 'variation') => {
      if (await chain.loadRoute(repository, path.targetId, next, picked))
        selectedRoutes[path.targetId] = next;
    }}
    <!-- While looking for more, only routes whose recipes are here can open. -->
    {@const closed = (index: number | undefined) =>
      index === undefined || chain.routeLoading || (chain.expanding && !path.routes[index])}
    <section class="chain-route" aria-label={`Route to ${label(path.targetId)}`}>
      <h2>
        {#if target}<ItemIcon entry={target} size={40} />{/if}
        <span
          >{label(path.targetId)}{#if found && !gathered}<small
              >{route.length} {route.length === 1 ? 'step' : 'steps'}</small
            >{/if}</span
        >
      </h2>
      {#if found}
        <!-- A line that goes on from what it also needs is as long as both parts. -->
        {#if path.farFetched && !way?.to}
          <p class="chain-note">
            Only far-fetched routes found. There may be no sensible way to do this.
          </p>
        {/if}
        <!-- Without inputs, the ways above are the choice. -->
        {#if methods.length > 1 && !chain.source}
          {@const heading = `${uid}-${position}`}
          {@const alike = methods.every(({ machine }) => machine === methods[0]!.machine)}
          <h3 id={heading}>{methods.length} routes</h3>
          <ChoiceRow labelledby={heading}>
            {#each methods as other (other.routes[0])}
              <!-- What tells them apart is the machine, if they need different ones. -->
              {@const own = machineOf(other.machine)}
              <!-- A single step from an input goes by its machine. The input is on the page already. -->
              {@const steps = [path.steps, ...(path.alternatives ?? [])][other.routes[0]!]}
              {@const byMachine =
                !!own && steps?.length === 1 && constraints.inputs.includes(other.through)}
              {@const machine = alike && !byMachine ? undefined : own}
              <button
                class="mc-button small wrap"
                title={machine?.name}
                aria-pressed={other === method}
                disabled={other !== method && closed(other.routes[0])}
                onclick={() => other !== method && open(other.routes[0]!, 'route')}
              >
                <WayIcon
                  entry={byMachine ? undefined : entries.get(other.through)}
                  machine={machine?.icon}
                />
                <span>{byMachine ? own.name : label(other.through)}</span>
              </button>
            {/each}
          </ChoiceRow>
        {/if}
        {#if chain.expanding}
          <button class="mc-button small more" onclick={() => chain.cancelMore()}
            >Stop looking</button
          >
        {:else if path.limited && chain.routeLimit < 50 && !chain.source}
          <button
            class="mc-button small more"
            disabled={chain.loading}
            onclick={() => chain.searchMore()}>+ Find more routes</button
          >
        {/if}
        <div class="chain-expanding" role="status">
          {#if chain.expanding}<ProgressBar thin label="Looking for more routes" />{/if}
        </div>
      {/if}
      {#snippet header()}
        {#if variations.length > 1}
          <div class="variations">
            <Pager
              page={variation}
              pages={variations.length}
              label={`Variations of the route to ${label(path.targetId)}`}
              noun="variation"
              previousDisabled={closed(variations[variation - 1])}
              nextDisabled={closed(variations[variation + 1])}
              change={(next) => open(variations[next]!, 'variation')}
            >
              <InfoTip label="Variation">
                The same route with some different steps or ingredients. The first is usually the
                best.
              </InfoTip>
              {variation + 1} of {variations.length}
            </Pager>
          </div>
        {/if}
      {/snippet}
      {#if gathered && found}
        <div class="found-page">{@render page(chain.source!)}</div>
      {:else if found}
        {#snippet place()}{@render page(chain.source!)}{/snippet}
        {@const origin =
          chain.source && paged(chain.source)
            ? {
                entry: entries.get(chain.source.id),
                machine: collector(chain.source),
                page: place,
              }
            : undefined}
        {#key route}
          <ChainRoute
            {header}
            {origin}
            recipes={route}
            references={[path.steps, ...(path.alternatives ?? [])][routeIndex]}
            {inputs}
            targetId={path.targetId}
            {entries}
            machineIcon={(typeId) => machineOf(typeId)?.icon}
            {navigate}
            make={(id) => {
              chain.reportFollow(id, 'routes');
              make(id);
            }}
            follow={(id) => {
              chain.reportFollow(id, 'through');
              follow(id, path.targetId);
            }}
            load={async (reference) => (await repository.chainRecipes([reference]))[0]!}
            switched={(step, from, to) => chain.reportSwitch(step, from, to)}
            failure={(error) => chain.reportFailure(error, 'machine')}
          />
        {/key}
      {:else}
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
              text={`Allow more steps${chain.allowExtras || missed ? '' : ' or other ingredients'}, ${missed}or add more of what you have.`}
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
  .where {
    margin: 10px 0 0;
    color: var(--color-text-muted);
    font-size: var(--text-md);
  }
  .chain-route .where {
    margin: 0 0 12px;
  }
  h3 {
    margin: 0;
    font: 400 16px/24px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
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
  .chain-sources > h3,
  .chain-route > h3 {
    margin-top: 16px;
  }
  .more {
    margin-top: 12px;
  }
  @media (max-width: 520px) {
    .more {
      width: 100%;
    }
  }
  .variations {
    display: flex;
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-text);
    font: inherit;
    text-align: inherit;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }
  .link:hover {
    color: var(--color-selected);
  }
  .found {
    text-align: center;
  }
  .collector {
    max-width: 550px;
    box-sizing: border-box;
    padding: 12px;
    border: 2px solid var(--color-border);
    background: var(--color-surface-sunken);
  }
  .found-page {
    max-width: 550px;
    margin: 16px auto 0;
  }
  .chain-route .found-page {
    margin-inline: 0;
  }
  .chain-expanding {
    height: 6px;
    margin: 8px 0;
  }
</style>
