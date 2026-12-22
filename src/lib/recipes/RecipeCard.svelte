<script lang="ts">
  import { thaumcraftUiFor } from './thaumcraftUi';
  import { ItemTouch } from '../items/itemTouch.svelte';
  import type { CatalogEntry, Recipe, RecipeView } from '../types';
  import FloatingCatalogTooltip from '../tooltips/FloatingCatalogTooltip.svelte';
  import ItemIcon from '../items/ItemIcon.svelte';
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
  }

  function inspectCrafter(id: string, view: 'recipes' | 'machineUsages') {
    crafterModalOpen = false;
    navigate(id, view);
  }

  function crafterRole(role: 'singleblock' | 'multiblock' | 'default'): string {
    if (role === 'singleblock') return 'Single-block machine tier';
    if (role === 'multiblock') return 'Multiblock machine';
    return 'Default crafter';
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
          aria-label={`${crafter.name}: view valid machines for ${recipe.type}`}
          onpointerenter={showPointerTooltip}
          onpointermove={movePointerTooltip}
          onpointerleave={() => (tooltipVisible = false)}
          onfocus={showFocusTooltip}
          onblur={() => (tooltipVisible = false)}
          onclick={openCrafterModal}
          oncontextmenu={(event) => {
            event.preventDefault();
            navigate(crafter.id, 'machineUsages');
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
  <div class="recipe-stage">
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
    action="Click: Valid machines · Right-click: Current machine usages"
  />
{/if}

<svelte:window
  onkeydown={(event) => {
    if (crafterModalOpen && event.key === 'Escape') crafterModalOpen = false;
  }}
/>

{#if crafterModalOpen}
  <div
    class="crafter-scrim"
    role="presentation"
    onclick={(event) => {
      if (event.currentTarget === event.target) crafterModalOpen = false;
    }}
  >
    <div
      class="crafter-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Valid machines for ${recipe.type}`}
    >
      <button class="crafter-close" onclick={() => (crafterModalOpen = false)} aria-label="Close">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"></path></svg>
      </button>
      <p>VALID MACHINES</p>
      <h2>{recipe.type}</h2>
      <div class="crafter-list">
        {#each crafterOptions as option (option.id)}
          <section class:current={option.id === recipe.crafterId} class="crafter-option">
            <ItemIcon entry={option.entry} size={56} />
            <div>
              <b>{option.entry.name}</b>
              <small
                >{crafterRole(option.role)}{option.id === recipe.crafterId
                  ? ' · shown on this recipe'
                  : ''}</small
              >
            </div>
            <span>
              <button class="mc-button" onclick={() => inspectCrafter(option.id, 'recipes')}
                >Recipes</button
              >
              <button class="mc-button" onclick={() => inspectCrafter(option.id, 'machineUsages')}
                >Machine Usages</button
              >
            </span>
          </section>
        {:else}
          <div class="crafter-empty">
            No concrete machine entries are available for this category.
          </div>
        {/each}
      </div>
    </div>
  </div>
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
  .crafter-scrim {
    position: fixed;
    inset: 0;
    z-index: 70;
    display: grid;
    place-items: center;
    padding: 18px;
    background: var(--neutral-12-a80);
    backdrop-filter: blur(6px);
  }
  .crafter-modal {
    position: relative;
    width: min(620px, 100%);
    max-height: min(82vh, 720px);
    overflow: auto;
    padding: 28px;
    border: 1px solid var(--neutral-43);
    border-radius: var(--radius-lg);
    background: var(--color-surface);
    box-shadow: 0 30px 90px var(--black);
    text-align: left;
  }
  .crafter-modal > p {
    margin: 0 46px 7px 0;
    color: var(--neutral-74);
    font:
      9px/13px Minecraft,
      ui-sans-serif,
      system-ui,
      sans-serif;
    letter-spacing: 0;
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  .crafter-modal h2 {
    margin: 0 46px 20px 0;
    color: var(--color-text);
    font:
      18px/24px Minecraft,
      ui-sans-serif,
      system-ui,
      sans-serif;
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  .crafter-close {
    position: absolute;
    right: 10px;
    top: 10px;
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-text-muted);
    cursor: pointer;
  }
  .crafter-close svg {
    width: 21px;
    height: 21px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
  }
  .crafter-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .crafter-option {
    display: grid;
    grid-template-columns: 56px minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    padding: 12px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-raised);
  }
  .crafter-option.current {
    border-color: var(--neutral-57);
    background: var(--neutral-32);
  }
  .crafter-option > div {
    min-width: 0;
  }
  .crafter-option b,
  .crafter-option small {
    display: block;
  }
  .crafter-option b {
    overflow: hidden;
    color: var(--neutral-92);
    font-size: var(--text-base);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .crafter-option small {
    margin-top: 5px;
    color: var(--neutral-69);
    font-size: var(--text-xs);
  }
  .crafter-option > span {
    display: flex;
    gap: 7px;
  }
  .crafter-option button {
    min-width: 82px;
    min-height: 44px;
    padding: 0 11px;
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-md);
    background: var(--neutral-35);
    color: var(--neutral-92);
    font-weight: 700;
    cursor: pointer;
  }
  .crafter-option button:first-child {
    background: var(--neutral-87);
    color: var(--neutral-21);
    border-color: var(--neutral-87);
  }
  .crafter-empty {
    padding: 28px 12px;
    color: var(--color-text-subtle);
    text-align: center;
  }
  @media (max-width: 520px) {
    .recipe-flow {
      grid-template-columns: max-content 46px max-content;
      padding: 12px 8px;
    }
    .crafter-scrim {
      align-items: center;
      padding: max(16px, env(safe-area-inset-top)) 16px max(16px, env(safe-area-inset-bottom));
    }
    .crafter-modal {
      max-height: calc(100dvh - 32px);
      padding: 24px 16px;
    }
    .crafter-option {
      grid-template-columns: 56px minmax(0, 1fr);
    }
    .crafter-option > span {
      grid-column: 1/-1;
    }
    .crafter-option button {
      flex: 1;
    }
  }
</style>
