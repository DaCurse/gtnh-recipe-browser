<script lang="ts">
  import { trackEvent } from '../analytics';
  import { thaumcraftUiFor } from './thaumcraftUi';
  import { ItemTouch, mouseHint } from '../items/itemTouch.svelte';
  import type { CatalogEntry, Recipe, RecipeView } from '../types';
  import FloatingCatalogTooltip from '../tooltips/FloatingCatalogTooltip.svelte';
  import ItemActionRow from '../items/ItemActionRow.svelte';
  import ItemIcon from '../items/ItemIcon.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import Window from '../ui/Window.svelte';
  import RecipeGrid from './RecipeGrid.svelte';
  import MachineRecipeStage from './MachineRecipeStage.svelte';
  import RecipeStats from './RecipeStats.svelte';
  import RecipeProgress from './RecipeProgress.svelte';
  import {
    defaultProgressWidget,
    machineUiBounds,
    machineUiFor,
    machineUiTheme,
    RECIPE_UI_SCALE,
  } from './machineUi';
  import { fadeOverflow } from '../ui/fadeOverflow';
  import { recipeItemInputLabel } from './recipePresentation';
  let {
    recipe,
    title = recipe.type,
    navigate,
    resolve,
  }: {
    recipe: Recipe;
    /** The NEI tab's name, which can differ from the machine's own recipe map. */
    title?: string;
    navigate: (id: string, view: RecipeView) => void;
    resolve: (id: string) => CatalogEntry | undefined;
  } = $props();
  const thaumcraftUi = $derived(thaumcraftUiFor(recipe));
  const displayRecipe = $derived(thaumcraftUi?.recipe ?? recipe);
  const machineUi = $derived(thaumcraftUi?.profile ?? machineUiFor(recipe));
  const layoutWidth = $derived(
    machineUi
      ? machineUiBounds(machineUi).width * RECIPE_UI_SCALE + 40
      : (Math.max(recipe.layout.itemInputs.columns, recipe.layout.fluidInputs.columns) +
          Math.max(recipe.layout.itemOutputs.columns, recipe.layout.fluidOutputs.columns)) *
          18 *
          RECIPE_UI_SCALE +
          78,
  );
  const crafter = $derived(recipe.crafterId ? resolve(recipe.crafterId) : undefined);
  let tooltipVisible = $state(false);
  const touch = new ItemTouch();
  let tooltipX = $state(0);
  let tooltipY = $state(0);
  let crafterModalOpen = $state(false);
  const crafterOptions = $derived(
    (recipe.crafters?.length
      ? recipe.crafters
      : recipe.crafterId
        ? [{ id: recipe.crafterId, role: 'default' as const }]
        : []
    ).flatMap((option) => {
      const entry = resolve(option.id);
      return entry ? [{ ...option, entry }] : [];
    }),
  );

  const itemInputs = $derived(
    recipe.inputs.filter(
      (ingredient) => ingredient.kind !== 'fluid' && resolve(ingredient.id)?.kind !== 'fluid',
    ),
  );
  const fluidInputs = $derived(
    recipe.inputs.filter(
      (ingredient) => ingredient.kind === 'fluid' || resolve(ingredient.id)?.kind === 'fluid',
    ),
  );
  const itemOutputs = $derived(
    recipe.outputs.filter(
      (ingredient) => ingredient.kind !== 'fluid' && resolve(ingredient.id)?.kind !== 'fluid',
    ),
  );
  const fluidOutputs = $derived(
    recipe.outputs.filter(
      (ingredient) => ingredient.kind === 'fluid' || resolve(ingredient.id)?.kind === 'fluid',
    ),
  );
  const itemInputLabel = $derived(
    recipeItemInputLabel(recipe.type, recipe.layout.shapeless, recipe.layout.itemInputs),
  );

  function showPointerTooltip(event: PointerEvent) {
    if (event.pointerType === 'touch') return;
    tooltipVisible = true;
    tooltipX = event.clientX;
    tooltipY = event.clientY;
  }

  function movePointerTooltip(event: PointerEvent) {
    if (!tooltipVisible || event.pointerType === 'touch') return;
    tooltipX = event.clientX;
    tooltipY = event.clientY;
  }

  function showFocusTooltip(event: FocusEvent) {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    tooltipVisible = true;
    tooltipX = rect.right;
    tooltipY = rect.bottom;
  }

  function openCrafterModal() {
    tooltipVisible = false;
    crafterModalOpen = true;
    trackEvent('machine_list_opened', { tab: title, machines: crafterOptions.length });
  }

  function inspectCrafter(id: string, view: RecipeView) {
    crafterModalOpen = false;
    navigate(id, view);
  }

  function crafterNote(role: 'singleblock' | 'multiblock' | 'default', current: boolean) {
    return [current ? 'Used by this recipe' : '', role === 'multiblock' ? 'Multiblock' : '']
      .filter(Boolean)
      .join(' · ');
  }
</script>

<article
  class="card nei-panel"
  class:wide={layoutWidth > 550}
  style:--recipe-text={machineUiTheme.textColor}
  style:--recipe-title={machineUiTheme.titleColor}
  style:--recipe-shadow={machineUiTheme.textShadow}
>
  <div class="card-head">
    <div>
      {#if crafter}
        <button
          class="machine-mark interactive"
          use:touch.action={{
            key: crafter.id,
            entry: crafter,
            activate: openCrafterModal,
            hold: openCrafterModal,
            clearHover: () => (tooltipVisible = false),
          }}
          aria-label={`${crafter.name}: machines for ${recipe.type}`}
          onpointerenter={showPointerTooltip}
          onpointermove={movePointerTooltip}
          onpointerleave={() => (tooltipVisible = false)}
          onfocus={showFocusTooltip}
          onblur={() => (tooltipVisible = false)}
          onclick={openCrafterModal}
          oncontextmenu={(event) => {
            event.preventDefault();
            navigate(crafter.id, 'usages');
          }}
        >
          <ItemIcon entry={crafter} size={40} frame={false} />
        </button>
      {:else}
        <span class="machine-mark">⚙</span>
      {/if}
      <strong>{title}</strong>
    </div>
  </div>
  <div class="recipe-stage" use:fadeOverflow>
    {#if machineUi}
      <MachineRecipeStage recipe={displayRecipe} profile={machineUi} {navigate} {resolve} />
    {:else}
      <div class="recipe-flow">
        <div class="io-side">
          <RecipeGrid
            dimensions={recipe.layout.itemInputs}
            ingredients={itemInputs}
            {navigate}
            {resolve}
            label={itemInputLabel}
          />
          <RecipeGrid
            dimensions={recipe.layout.fluidInputs}
            ingredients={fluidInputs}
            {navigate}
            {resolve}
            label="Fluids"
            fluid
          />
        </div>
        <div class="arrow"><RecipeProgress widget={defaultProgressWidget} /></div>
        <div class="io-side">
          <RecipeGrid
            dimensions={recipe.layout.itemOutputs}
            ingredients={itemOutputs}
            {navigate}
            {resolve}
            label="Output"
            showChances
            compactAmounts={recipe.compactOutputAmounts}
          />
          <RecipeGrid
            dimensions={recipe.layout.fluidOutputs}
            ingredients={fluidOutputs}
            {navigate}
            {resolve}
            label="Fluid output"
            fluid
            showChances
          />
        </div>
      </div>
    {/if}
  </div>
  <RecipeStats {recipe} />
</article>

{#if crafter && tooltipVisible}
  <FloatingCatalogTooltip
    entry={crafter}
    x={tooltipX}
    y={tooltipY}
    action={mouseHint('Click: Machines', 'Right-click: Usages')}
  />
{/if}

{#if crafterModalOpen}
  <Window
    name="crafter-modal"
    title={`Machines for ${recipe.type}`}
    width={640}
    close={() => (crafterModalOpen = false)}
  >
    {#each crafterOptions as option (option.id)}
      <ItemActionRow
        entry={option.entry}
        note={crafterNote(option.role, option.id === recipe.crafterId)}
        current={option.id === recipe.crafterId}
        actions={[
          { label: 'Recipes', run: () => inspectCrafter(option.id, 'recipes') },
          { label: 'Usages', run: () => inspectCrafter(option.id, 'usages') },
        ]}
      />
    {:else}
      <EmptyState title="No machines listed" />
    {/each}
  </Window>
{/if}

<style>
  .card {
    width: 100%;
    min-width: 0;
    max-width: 550px;
    justify-self: start;
  }
  .card.wide {
    grid-column: 1/-1;
    max-width: none;
  }
  .card-head {
    min-height: 48px;
    padding: 0 10px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    color: var(--recipe-title);
    text-shadow: var(--recipe-shadow);
    font:
      400 18px/24px Minecraft,
      monospace;
  }
  .card-head strong {
    font-weight: 400;
  }
  .machine-mark {
    display: inline-grid;
    place-items: center;
    width: 42px;
    height: 42px;
    margin-right: 8px;
    color: var(--neutral-78);
    vertical-align: middle;
  }
  .machine-mark.interactive {
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
  }
  .machine-mark.interactive:hover {
    filter: brightness(1.14);
  }
  .recipe-stage {
    min-height: 132px;
    overflow-x: auto;
    scrollbar-width: thin;
    scrollbar-color: var(--neutral-43) transparent;
  }
  .recipe-flow {
    min-width: max-content;
    min-height: 132px;
    display: grid;
    grid-template-columns: max-content 38px max-content;
    justify-content: center;
    align-items: center;
    gap: 6px;
    padding: 12px 8px;
  }
  .io-side {
    min-width: 48px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 8px;
  }
  .arrow {
    width: 38px;
    height: 34px;
  }
  @media (max-width: 520px) {
    .recipe-flow {
      grid-template-columns: max-content 46px max-content;
    }
  }
</style>
