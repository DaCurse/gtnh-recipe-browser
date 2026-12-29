<script lang="ts">
  import CatalogPane from '../catalog/CatalogPane.svelte';
  import { trackEvent } from '../analytics';
  import ItemIcon from '../items/ItemIcon.svelte';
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
  import ChainExamples from './ChainExamples.svelte';
  import RecipeChain from './RecipeChain.svelte';
  import RecipeChoices from './RecipeChoices.svelte';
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
  }: {
    mode?: 'recipes' | 'chain';
    setMode: (mode: 'recipes' | 'chain') => void;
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
  const hasConstraints = $derived(constraints.inputs.length + constraints.outputs.length > 0);
  const missing = $derived(
    [...constraints.inputs, ...constraints.outputs].filter((id) => !entries.has(id)).length,
  );
  let picker = $state<'inputs' | 'outputs' | null>(null);
  let pickerQuery = $state('');
  let pickerInput = $state<HTMLInputElement>();
  let pickerWidth = $state(410);
  let resizing = $state(false);
  let opener = $state<HTMLButtonElement>();
  const tooltip = new CatalogTooltipHover();
  $effect(() => {
    const id = tooltip.entry?.id;
    if (id && !constraints.inputs.includes(id) && !constraints.outputs.includes(id))
      tooltip.clear();
  });

  function openPicker(side: 'inputs' | 'outputs', event: MouseEvent) {
    tooltip.clear();
    opener = event.currentTarget as HTMLButtonElement;
    pickerQuery = '';
    picker = side;
  }
  function closePicker() {
    picker = null;
  }
  function add(id: string) {
    if (!picker) return;
    if (!constraints[picker].includes(id))
      trackEvent('finder_ingredient_added', {
        ingredient_id: id,
        ingredient_name: entries.get(id)?.name ?? id,
        side: picker,
        mode,
        dataset_version: repository.gtnhVersion,
      });
    change({ ...constraints, [picker]: [...new Set([...constraints[picker], id])] });
    closePicker();
  }
  function remove(side: 'inputs' | 'outputs', id: string) {
    tooltip.clear();
    change({ ...constraints, [side]: constraints[side].filter((selected) => selected !== id) });
  }
</script>

<main class="finder-page" aria-labelledby="finder-title">
  <div class="finder-content">
    <div class="finder-heading">
      <div>
        <div class="finder-title">
          <h1 id="finder-title">{mode === 'chain' ? 'Recipe chain' : 'Recipe finder'}</h1>
          <InfoTip label="How this works">
            {#if mode === 'chain'}
              Add what you want to make. Add what you have too, or leave the inputs empty to see
              what it comes from. Amounts and machine tiers aren’t checked.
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
          class="mc-button"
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
    <div class="finder-constraints">
      {#each ['inputs', 'outputs'] as side (side)}
        {@const direction = side as 'inputs' | 'outputs'}
        <section
          class="constraint-side"
          aria-label={side === 'inputs' ? 'Required inputs' : 'Required outputs'}
        >
          <div class="side-heading">
            <h2>{side === 'inputs' ? 'Inputs' : 'Outputs'}</h2>
            <button class="mc-button" onclick={(event) => openPicker(direction, event)}
              >+ Add {side === 'inputs' ? 'input' : 'output'}</button
            >
          </div>
          <div class="ingredient-chips">
            {#each constraints[direction] as id (id)}
              {@const entry = entries.get(id)}
              <div class="ingredient-chip">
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
                  aria-label={`Remove ${entry?.name ?? id} from ${side}`}
                  title="Remove"
                  onfocus={(event) => tooltip.focus(event, entry)}
                  onblur={() => tooltip.clear()}
                  onclick={() => remove(direction, id)}><CloseIcon /></button
                >
              </div>
            {:else}<p class="side-hint">
                {side === 'inputs' ? 'What goes in?' : 'What comes out?'} Items and fluids both work.
              </p>{/each}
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
        <RecipeChain {repository} {constraints} {navigate} />
      {:else}
        <EmptyState
          search={hasConstraints}
          title={constraints.outputs.length ? 'Add an input' : 'Add an output'}
          text={constraints.outputs.length
            ? 'Pick something you have, or keep only one output to see what it comes from.'
            : constraints.inputs.length
              ? 'Pick something you want to make.'
              : 'Pick what you want to make, or try one of these.'}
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
          text="Pick something you have or something you want to make."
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

{#if tooltip.entry}
  <FloatingCatalogTooltip entry={tooltip.entry} x={tooltip.x} y={tooltip.y} />
{/if}

{#if picker}
  <Window
    name="finder-picker"
    title={`Add ${picker === 'inputs' ? 'input' : 'output'}`}
    width={760}
    fill
    padded={false}
    close={closePicker}
    {opener}
  >
    <div class="picker-catalog">
      <CatalogPane
        searchContext={picker === 'inputs' ? 'finder_input' : 'finder_output'}
        selected={repository.entries[0]!}
        detailsOpen={false}
        bind:query={pickerQuery}
        bind:searchInput={pickerInput}
        catalog={repository.browseEntries}
        entryById={repository.browseEntriesById}
        exactEntryById={entries}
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
    position: relative;
    display: flex;
    align-items: center;
    gap: 4px;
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
  .constraint-side {
    min-width: 0;
    padding: 14px;
    border: 2px solid var(--color-border);
    background: var(--color-surface-sunken);
  }
  .ingredient-chips {
    margin-top: 10px;
  }
  .ingredient-chip {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) 40px;
    align-items: center;
    gap: 10px;
    min-height: 52px;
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
    .finder-heading {
      align-items: flex-start;
    }
    .finder-heading p {
      font-size: var(--text-md);
    }
  }
</style>
