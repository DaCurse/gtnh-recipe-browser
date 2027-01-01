<script lang="ts">
  import CatalogPane from '../catalog/CatalogPane.svelte';
  import { trackEvent } from '../analytics';
  import ItemIcon from '../items/ItemIcon.svelte';
  import { ItemPlaces, provideItemPlaces } from '../items/itemPlaces.svelte';
  import FloatingCatalogTooltip from '../tooltips/FloatingCatalogTooltip.svelte';
  import { CatalogTooltipHover } from '../tooltips/catalogTooltipHover.svelte';
  import RecipeCard from '../recipes/RecipeCard.svelte';
  import CloseIcon from '../ui/CloseIcon.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import InfoTip from '../ui/InfoTip.svelte';
  import Pager from '../ui/Pager.svelte';
  import ProgressBar from '../ui/ProgressBar.svelte';
  import Window from '../ui/Window.svelte';
  import { pageRange } from '../ui/pageRange';
  import { countFontSize } from '../recipes/countFontSize';
  import FinderGuide from './FinderGuide.svelte';
  import ChainExamples from './ChainExamples.svelte';
  import RecipeChain from './RecipeChain.svelte';
  import RecipeChoices from './RecipeChoices.svelte';
  import { placeIngredient, type ChainSide as Side } from './placeIngredient';
  import { choicesByMachine } from './recipeChoices';
  import { RecipeFinderState } from './recipeFinderState.svelte';
  import type { DatasetRepository } from '../dataset/dataset';
  import type { RecipeConstraints } from './recipeFinder';
  import type { RecipeView } from '../types';

  let {
    repository,
    constraints,
    change,
    navigate,
    mode = 'recipes',
    setMode,
    guided = false,
    endGuide,
  }: {
    mode?: 'recipes' | 'chain';
    setMode: (mode: 'recipes' | 'chain') => void;
    guided?: boolean;
    endGuide: () => void;
    repository: DatasetRepository;
    constraints: RecipeConstraints;
    change: (next: RecipeConstraints) => void;
    navigate: (id: string, view: RecipeView) => void;
  } = $props();
  const finderState = new RecipeFinderState({
    repository: () => repository,
    constraints: () => constraints,
    ingredientName: (id) => entries.get(id)?.name ?? 'Unknown ingredient',
    enabled: () => mode === 'recipes',
  });
  const entries = $derived(repository.catalogEntriesById);
  const machines = $derived.by(() => {
    const types = new Map<string, { name: string; count: number; iconId?: string }>();
    for (const recipe of finderState.recipes) {
      const machine = types.get(recipe.type) ?? { name: recipe.type, count: 0 };
      machine.count += 1;
      machine.iconId ??= recipe.typeIconId ?? recipe.crafterId;
      types.set(recipe.type, machine);
    }
    return [...types.values()].sort((a, b) => a.name.localeCompare(b.name));
  });
  const filtered = $derived(
    finderState.machine
      ? finderState.recipes.filter((recipe) => recipe.type === finderState.machine)
      : finderState.recipes,
  );
  /** One machine lists its recipes. All of them together show what each has to offer. */
  const overview = $derived.by(() => {
    if (finderState.machine) return undefined;
    const machines = choicesByMachine(finderState.recipes, constraints);
    // The last one can still grow and would push the others around.
    return finderState.loading && machines.length > 1 ? machines.slice(0, -1) : machines;
  });
  const PAGE = 20;
  const listed = $derived(overview?.length ?? filtered.length);
  const pageCount = $derived(Math.max(1, Math.ceil(listed / PAGE)));
  const onPage = <Item,>(items: readonly Item[]) =>
    items.slice(finderState.page * PAGE, (finderState.page + 1) * PAGE);
  const SIDES = {
    inputs: { title: 'Inputs', region: 'Required inputs', one: 'input' },
    through: { title: 'Through', region: 'Intermediate', one: 'intermediate' },
    outputs: { title: 'Outputs', region: 'Required outputs', one: 'output' },
  };
  const sides = $derived<Side[]>(
    mode === 'chain' ? ['inputs', 'through', 'outputs'] : ['inputs', 'outputs'],
  );
  const through = $derived(mode === 'chain' ? constraints.through : undefined);
  const chosen = (side: Side) =>
    side === 'through' ? (through ? [through] : []) : constraints[side];
  const selected = $derived(sides.flatMap(chosen));
  const hasConstraints = $derived(selected.length > 0);
  const missing = $derived(selected.filter((id) => !entries.has(id)).length);
  /**
   * The items that NEI draws fluids with. They look like the fluids and come before them, but no
   * recipe has one. For now only the finder hides them.
   */
  const FLUID_DISPLAY = /^i:(NotEnoughItems:neiFluidDisplay|gregtech:gt\.GregTech_FluidDisplay):/;
  let picker = $state<Side | null>(null);
  let pickerQuery = $state('');
  let pickerInput = $state<HTMLInputElement>();
  let pickerWidth = $state(410);
  let resizing = $state(false);
  let opener = $state<HTMLButtonElement>();
  const tooltip = new CatalogTooltipHover();
  $effect(() => {
    const id = tooltip.entry?.id;
    if (id && !selected.includes(id)) tooltip.clear();
  });

  function openPicker(side: Side, event: MouseEvent) {
    tooltip.clear();
    opener = event.currentTarget as HTMLButtonElement;
    pickerQuery = '';
    picker = side;
  }
  function closePicker() {
    picker = null;
  }
  function trackAdded(side: Side, id: string, added_by: 'picker' | 'drag' | 'menu') {
    trackEvent('finder_ingredient_added', {
      ingredient_id: id,
      ingredient_name: entries.get(id)?.name ?? id,
      side,
      added_by,
      mode,
      dataset_version: repository.gtnhVersion,
    });
  }
  function add(id: string) {
    if (!picker) return;
    if (!chosen(picker).includes(id)) trackAdded(picker, id, 'picker');
    change({
      ...constraints,
      [picker]: picker === 'through' ? id : [...new Set([...constraints[picker], id])],
    });
    closePicker();
  }
  let sidesView: HTMLElement;
  function startOver(wanted: RecipeConstraints) {
    change(wanted);
    // The button that was pressed goes away with the old route.
    sidesView.focus({ preventScroll: true });
    sidesView.scrollIntoView({ block: 'start' });
  }
  /** What is in the steps of a chain or on one of its sides can go to any side. */
  const places = new ItemPlaces(
    () => (mode === 'chain' ? sides.map((side) => ({ key: side, name: SIDES[side].title })) : []),
    (place, id, by) => {
      const side = place as Side;
      if (chosen(side).includes(id)) return;
      if (!selected.includes(id)) trackAdded(side, id, by);
      startOver(placeIngredient(constraints, side, id));
    },
  );
  provideItemPlaces(places);
  function remove(side: Side, id: string) {
    tooltip.clear();
    change({
      ...constraints,
      [side]:
        side === 'through' ? undefined : constraints[side].filter((selected) => selected !== id),
    });
  }
</script>

<main class="finder-page" aria-labelledby="finder-title">
  <div class="finder-content">
    <div class="finder-heading">
      <div>
        <div class="finder-title">
          <h1 id="finder-title">{mode === 'chain' ? 'Recipe chain' : 'Recipe finder'}</h1>
          <InfoTip icon label="How this works">
            {#if mode === 'chain'}
              Inputs are optional. Without any, you get suggestions for what to start from. Amounts
              and machine tiers are ignored.
            {:else}
              Matches include every selected input and output. Extra ingredients are allowed;
              amounts are ignored. Interchangeable ingredients are supported.
            {/if}
          </InfoTip>
        </div>
        <p>
          {mode === 'chain'
            ? 'Trace a route from available inputs to the outputs you want.'
            : 'Know part of a recipe? Add its inputs or outputs to find it across all machines.'}
        </p>
      </div>
      {#if hasConstraints}<button
          class="mc-button small"
          onclick={() => change({ inputs: [], outputs: [] })}>Clear all</button
        >{/if}
    </div>
    <nav class="finder-modes" aria-label="Finder mode">
      <button class="mc-button" aria-pressed={mode === 'recipes'} onclick={() => setMode('recipes')}
        >Single recipe</button
      >
      <button class="mc-button" aria-pressed={mode === 'chain'} onclick={() => setMode('chain')}
        >Recipe chain</button
      >
    </nav>
    <div
      class="finder-constraints"
      class:three={sides.length > 2}
      class:dropping={places.dragged}
      tabindex="-1"
      bind:this={sidesView}
    >
      {#each sides as side (side)}
        {@const { title, region, one } = SIDES[side]}
        <!-- On phones, the optional one waits until there is something to look for. -->
        <section
          class="constraint-side"
          data-side={side}
          data-item-place={side}
          class:over={places.dragged?.over === side}
          class:later={side === 'through' && !hasConstraints}
          aria-label={region}
        >
          <div class="side-heading">
            <h2>{title}</h2>
            <button
              class="mc-button"
              aria-label={side === 'through' ? `${through ? 'Change' : 'Add'} ${one}` : undefined}
              onclick={(event) => openPicker(side, event)}
              >{side !== 'through' ? `+ Add ${one}` : through ? 'Change' : '+ Add'}</button
            >
          </div>
          <div class="ingredient-chips">
            {#each chosen(side) as id (id)}
              {@const entry = entries.get(id)}
              <div
                class="ingredient-chip"
                class:movable={entry && places.list.length}
                use:places.drag={{ entry, started: () => tooltip.clear() }}
              >
                {#if entry}<ItemIcon {entry} size={32} />{/if}
                <!-- svelte-ignore a11y_no_static_element_interactions (The tooltip repeats what the item's own page shows.) -->
                <span
                  onpointerenter={(event) => tooltip.pointer(event, entry)}
                  onpointermove={(event) => tooltip.pointer(event)}
                  onpointerleave={() => tooltip.clear()}
                  >{entry?.name ?? id}<small class:mod={entry}
                    >{entry?.mod ?? `Not in ${repository.gtnhVersion}`}</small
                  ></span
                >
                <button
                  aria-label={`Remove ${entry?.name ?? id} from ${title.toLowerCase()}`}
                  title="Remove"
                  onfocus={(event) => tooltip.focus(event, entry)}
                  onblur={() => tooltip.clear()}
                  onclick={() => remove(side, id)}><CloseIcon /></button
                >
              </div>
            {:else}{#if side === 'through'}<p class="side-hint">
                  Optional. Only shows routes that use this.
                </p>{/if}{/each}
          </div>
        </section>
      {/each}
    </div>
    {#if missing}<div class="finder-warning" role="alert">
        <b
          >{missing === 1 ? 'One ingredient isn’t' : `${missing} ingredients aren’t`} in {repository.gtnhVersion}</b
        >
        <p>
          Remove {missing === 1 ? 'it' : 'them'}, or switch to a version that has {missing === 1
            ? 'it'
            : 'them'}.
        </p>
      </div>{/if}
    {#if mode === 'chain'}
      {#if constraints.outputs.length && (constraints.inputs.length || constraints.outputs.length === 1)}
        <RecipeChain
          {repository}
          {constraints}
          {navigate}
          make={(id) => startOver({ inputs: [], outputs: [id] })}
          follow={(through, output) => startOver({ inputs: [], through, outputs: [output] })}
        />
      {:else}
        <EmptyState
          search={hasConstraints}
          title={constraints.outputs.length ? 'Add an input' : 'Add an output'}
          text={constraints.outputs.length
            ? 'Pick something you have, or keep only one output to get suggestions.'
            : constraints.inputs.length
              ? 'Find routes to it from your inputs.'
              : 'Find routes to any item or try one of these.'}
        >
          {#if !hasConstraints}<ChainExamples {entries} open={change} />{/if}
        </EmptyState>
      {/if}
    {:else}
      {#if hasConstraints && !missing}
        <div class="finder-results-bar">
          <h2 aria-live="polite">
            {#if finderState.loading && !filtered.length}
              Finding recipes…
            {:else}
              {filtered.length.toLocaleString()} matching {filtered.length === 1
                ? 'recipe'
                : 'recipes'}{finderState.loading ? ' so far' : ''}
            {/if}
          </h2>
          <!-- Always takes its space, so recipes stay put when loading ends. -->
          <div class="finder-bar">
            {#if finderState.loading}<div class="finder-progress">
                <ProgressBar
                  thin
                  label="Finding recipes"
                  value={finderState.total
                    ? (100 * finderState.loaded) / finderState.total
                    : undefined}
                />
              </div>{/if}
          </div>
        </div>
      {/if}
      {#if finderState.recipes.length}
        <nav class="type-row finder-machines" aria-label="Filter by machine">
          <button
            class="machine-tab"
            class:active={!finderState.machine}
            aria-pressed={!finderState.machine}
            aria-label="All machines"
            onclick={() => {
              finderState.machine = '';
              finderState.page = 0;
            }}
          >
            <span class="machine-tab-icon">
              <span class="machine-tab-slot">
                <svg viewBox="0 0 24 24" aria-hidden="true"
                  ><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" /></svg
                >
              </span>
              <span
                class="machine-tab-count"
                style:font-size={countFontSize(finderState.recipes.length)}
                aria-hidden="true">{finderState.recipes.length.toLocaleString()}</span
              >
            </span>
            <small>All machines</small>
          </button>
          {#each machines as machine (machine.name)}
            {@const icon = machine.iconId ? entries.get(machine.iconId) : undefined}
            {@const active = finderState.machine === machine.name}
            <button
              class="machine-tab"
              class:active
              aria-pressed={active}
              aria-label={machine.name}
              title={`${machine.name} (${machine.count.toLocaleString()})`}
              onclick={() => {
                if (!active)
                  trackEvent('finder_machine_selected', {
                    machine: machine.name,
                    result_count: machine.count,
                    machine_count: machines.length,
                    dataset_version: repository.gtnhVersion,
                  });
                finderState.machine = machine.name;
                finderState.page = 0;
              }}
            >
              <span class="machine-tab-icon">
                {#if icon}<ItemIcon
                    entry={icon}
                    size={64}
                    spritePixels={64}
                    selected={active}
                  />{:else}<span class="machine-tab-slot">⚙</span>{/if}
                <span
                  class="machine-tab-count"
                  style:font-size={countFontSize(machine.count)}
                  aria-hidden="true">{machine.count.toLocaleString()}</span
                >
              </span>
              <small class:single-word={!/\s/.test(machine.name)}>{machine.name}</small>
            </button>
          {/each}
        </nav>
      {/if}
      {#if finderState.error}
        <EmptyState
          error
          title="Recipes didn’t load"
          text="Check your connection and try again."
          details={finderState.error}
          retry={() => finderState.retry()}
        />
      {:else if !hasConstraints}
        <EmptyState
          search
          title="Add an ingredient to start"
          text="Find recipes that use it or make it."
        />
      {:else if !missing && !finderState.loading && !filtered.length}
        <EmptyState
          title="No recipes match"
          text="Remove an ingredient, or check which side it belongs on."
        />
      {/if}
      <div class="recipe-list finder-recipes" class:filling={finderState.loading}>
        {#if overview}
          {#key constraints}
            {#each onPage(overview) as { machine, choices } (machine)}<RecipeChoices
                {machine}
                {choices}
                wanted={constraints.outputs.length > 0}
                {entries}
                {navigate}
              />{/each}
          {/key}
        {:else}
          {#each onPage(filtered) as recipe (recipe.id)}<RecipeCard
              {recipe}
              {navigate}
              resolve={(id) => entries.get(id)}
            />{/each}
        {/if}
      </div>
      {#if pageCount > 1}
        <div class="finder-pagination">
          <Pager
            page={finderState.page}
            pages={pageCount}
            label="Finder result pages"
            text={`${pageRange(finderState.page, PAGE, listed)}${overview ? ' machines' : ''}`}
            change={(page) => (finderState.page = page)}
          />
        </div>
      {/if}
    {/if}
  </div>
</main>

{#if guided}
  <FinderGuide {constraints} {change} {mode} {setMode} close={endGuide} />
{/if}

{#if tooltip.entry}
  <FloatingCatalogTooltip entry={tooltip.entry} x={tooltip.x} y={tooltip.y} />
{/if}

{#if places.dragged}
  {@const { entry, x, y } = places.dragged}
  <div class="dragged" style:left={`${x}px`} style:top={`${y}px`} aria-hidden="true">
    <ItemIcon {entry} size={48} frame={false} />
  </div>
{/if}

{#if picker}
  <Window
    name="finder-picker"
    title={`Add ${SIDES[picker].one}`}
    width={760}
    fill
    padded={false}
    close={closePicker}
    {opener}
  >
    <div class="picker-catalog">
      <CatalogPane
        searchContext={picker === 'outputs' ? 'finder_output' : 'finder_input'}
        selected={repository.entries[0]!}
        detailsOpen={false}
        bind:query={pickerQuery}
        bind:searchInput={pickerInput}
        catalog={repository.browseEntries}
        entryById={repository.browseEntriesById}
        exactEntryById={entries}
        without={(id) => FLUID_DISPLAY.test(id)}
        loadSearchDocuments={(ore) => repository.loadSearchDocuments(ore)}
        bind:sidebarWidth={pickerWidth}
        bind:sidebarResizing={resizing}
        select={add}
      />
    </div>
  </Window>
{/if}

<style>
  .finder-page {
    display: block;
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 28px 24px 60px;
  }
  .finder-content {
    max-width: 1120px;
    margin: auto;
    container-type: inline-size;
  }
  .finder-heading,
  .side-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  h1,
  h2 {
    margin: 0;
    font: 400 24px/32px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  h2 {
    font-size: 18px;
    line-height: 24px;
  }
  p {
    color: var(--color-text-subtle);
    line-height: 1.5;
  }
  .finder-title {
    display: flex;
    align-items: center;
    /* Only the "i" shows, not the room around it to tap. */
    margin-right: -10px;
  }
  h1 {
    white-space: nowrap;
  }
  .finder-heading p {
    margin: 2px 0 0;
  }
  .finder-modes {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 20px;
  }
  .finder-constraints {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
    margin-block: 20px 24px;
  }
  .three {
    grid-template-columns: 1fr 1fr 1fr;
  }
  /* Three boxes need the room for their names. The optional one goes below the others. */
  @container (min-width: 640px) and (max-width: 960px) {
    .three {
      grid-template-columns: 1fr 1fr;
    }
    .three > [data-side='through'] {
      order: 1;
      grid-column: 1 / -1;
    }
  }
  .constraint-side {
    min-width: 0;
    padding: 14px;
    border: 2px solid var(--color-border);
    background: var(--color-surface-sunken);
  }
  /* Stays in view while an item from further down is dragged to it. */
  .dropping {
    position: sticky;
    top: 0;
    z-index: 5;
  }
  .dropping > .constraint-side {
    border-color: var(--color-border-strong);
  }
  .dropping > .over {
    border-color: var(--color-selected);
  }
  .dragged {
    position: fixed;
    z-index: 2000;
    pointer-events: none;
    transform: translate(-50%, -50%);
  }
  .ingredient-chips > :first-child {
    margin-top: 10px;
  }
  .ingredient-chip {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) 40px;
    align-items: center;
    gap: 10px;
    min-height: 52px;
  }
  .movable {
    cursor: grab;
    user-select: none;
  }
  .ingredient-chip > span {
    grid-column: 2;
    color: var(--color-text);
    font: 400 16px/22px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
    overflow-wrap: anywhere;
  }
  .ingredient-chip small {
    display: block;
    color: var(--color-text-subtle);
    font: 400 var(--text-sm) / 16px var(--font-sans);
    text-shadow: none;
  }
  .ingredient-chip .mod {
    color: var(--blue-56);
    font-family: var(--font-pixel);
    text-shadow: 1px 1px var(--neutral-25);
  }
  .ingredient-chip button {
    grid-column: 3;
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-text-subtle);
    cursor: pointer;
  }
  .ingredient-chip button:hover {
    color: var(--color-text);
  }
  .side-hint {
    margin: 0;
    font-size: var(--text-md);
  }
  .finder-bar {
    height: 6px;
    margin-top: 8px;
  }
  .finder-machines {
    max-width: none;
    margin: 8px 0 16px;
    scrollbar-color: var(--color-border-strong) transparent;
  }
  .machine-tab-slot svg {
    width: 36px;
    height: 36px;
    fill: currentColor;
  }
  .finder-warning {
    margin-bottom: 20px;
  }
  .finder-warning b {
    color: var(--color-selected);
    font: 400 16px/22px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  .finder-warning p {
    margin: 4px 0 0;
    font-size: var(--text-md);
  }
  .finder-recipes {
    max-width: none;
  }
  /* The first card stays in its column when the second one arrives. */
  .filling {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 550px), 1fr));
  }
  .finder-pagination {
    margin-top: 24px;
  }
  .picker-catalog {
    display: grid;
    flex: 1;
    min-height: 0;
  }
  .picker-catalog :global(aside:where(.catalog-sidebar)) {
    height: 100%;
    min-height: 0;
    border: 0;
  }
  .picker-catalog :global(.sidebar-resizer) {
    display: none;
  }
  @media (max-width: 700px) {
    .finder-page {
      padding: 20px 14px 40px;
    }
    .finder-constraints {
      grid-template-columns: 1fr;
      gap: 12px;
    }
    .later {
      display: none;
    }
    .finder-heading {
      align-items: flex-start;
    }
    .finder-heading p {
      font-size: var(--text-md);
    }
    .finder-heading > button {
      flex: none;
    }
  }
</style>
