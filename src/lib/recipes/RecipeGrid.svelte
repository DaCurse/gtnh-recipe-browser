<script lang="ts">
  import { ItemTouch, mouseHint } from '../items/itemTouch.svelte';
  import FloatingCatalogTooltip from '../tooltips/FloatingCatalogTooltip.svelte';
  import IngredientChoice from '../items/IngredientChoice.svelte';
  import ItemIcon from '../items/ItemIcon.svelte';
  import SlotSurface from '../ui/SlotSurface.svelte';
  import { RECIPE_UI_SCALE, type UiSlot } from './machineUi';
  import { useItemPlaces } from '../items/itemPlaces.svelte';
  import { oreCycle } from '../items/oreCycle';
  import {
    ingredientGroupLabel,
    ingredientTooltipNotes,
    ingredientsByGridSlot,
  } from './recipePresentation';
  import type { CatalogEntry, GridDimensions, Ingredient } from '../types';

  let {
    dimensions,
    ingredients,
    navigate,
    resolve,
    label,
    showChances = false,
    positions,
    fluid = false,
    compactAmounts = false,
    showSlots = true,
    zoom = 1,
  }: {
    dimensions: GridDimensions;
    ingredients: Ingredient[];
    navigate: (id: string, view: 'recipes' | 'usages') => void;
    resolve: (id: string) => CatalogEntry | undefined;
    label?: string;
    showChances?: boolean;
    positions?: UiSlot[];
    fluid?: boolean;
    compactAmounts?: boolean;
    showSlots?: boolean;
    /** Shrinks the slots, but not the windows that they open. */
    zoom?: number;
  } = $props();

  const cellCount = $derived(positions?.length ?? dimensions.columns * dimensions.rows);
  const gridWidth = $derived(
    positions ? Math.max(0, ...positions.map((slot) => slot.pos[0] + 18)) : dimensions.columns * 18,
  );
  const gridHeight = $derived(
    positions ? Math.max(0, ...positions.map((slot) => slot.pos[1] + 18)) : dimensions.rows * 18,
  );
  const slots = $derived(Array.from({ length: cellCount }, (_, slot) => slot));
  const slotIngredients = $derived(ingredientsByGridSlot(ingredients, dimensions));
  let chooserOpen = $state(false);
  const touch = new ItemTouch();
  const places = useItemPlaces();
  let chosenItemId = $state('');
  let chosenGroupId = $state('');
  let tooltipSlot = $state(-1);
  let tooltipX = $state(0);
  let tooltipY = $state(0);
  const chosenItem = $derived(chosenItemId ? resolve(chosenItemId) : undefined);
  const chosenGroup = $derived(chosenGroupId ? resolve(chosenGroupId) : undefined);
  const tooltipIngredient = $derived(
    tooltipSlot >= 0 ? slotIngredients.get(tooltipSlot) : undefined,
  );
  const tooltipAlternatives = $derived(tooltipIngredient?.alternatives ?? []);
  const tooltipDisplayId = $derived(
    tooltipAlternatives.length > 0
      ? tooltipAlternatives[$oreCycle % tooltipAlternatives.length]
      : tooltipIngredient?.id,
  );
  const tooltipEntry = $derived(tooltipDisplayId ? resolve(tooltipDisplayId) : undefined);
  const tooltipGroupId = $derived(tooltipIngredient?.ingredientGroupId ?? '');

  function openGroupChooser(itemId: string, groupId: string) {
    hideTooltip();
    chosenItemId = itemId;
    chosenGroupId = groupId;
    chooserOpen = true;
  }

  function choose(id: string, view: 'recipes' | 'usages') {
    chooserOpen = false;
    navigate(id, view);
  }

  function showPointerTooltip(event: PointerEvent, slot: number) {
    if (event.pointerType === 'touch') return;
    tooltipSlot = slot;
    tooltipX = event.clientX;
    tooltipY = event.clientY;
  }

  function movePointerTooltip(event: PointerEvent) {
    if (tooltipSlot < 0 || event.pointerType === 'touch') return;
    tooltipX = event.clientX;
    tooltipY = event.clientY;
  }

  function showFocusTooltip(event: FocusEvent, slot: number) {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    tooltipSlot = slot;
    tooltipX = rect.right;
    tooltipY = rect.bottom;
  }

  function hideTooltip() {
    tooltipSlot = -1;
  }

  function displayAmount(value: number, fluid: boolean): string {
    const suffix = fluid ? 'L' : '';
    if (value >= 1_000_000_000) return `${Number((value / 1_000_000_000).toFixed(1))}B${suffix}`;
    if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(1))}M${suffix}`;
    if (value >= 10_000) return `${Number((value / 1_000).toFixed(1))}k${suffix}`;
    return `${value}${suffix}`;
  }

  function compactLabel(value: number, fluid: boolean): boolean {
    const label = displayAmount(value, fluid);
    // Pixel-font digits/suffixes advance 12px at 18px; the decimal advances 4px.
    const width = [...label].reduce((sum, char) => sum + (char === '.' ? 4 : 12), 0);
    return fluid || compactAmounts || width > 18 * RECIPE_UI_SCALE - 2;
  }
</script>

{#if cellCount > 0}
  <div class="grid-wrap" style:zoom>
    <div
      class="slot-grid"
      class:positioned={positions !== undefined}
      style:--slot-size={`${18 * RECIPE_UI_SCALE}px`}
      style:width={`${gridWidth * RECIPE_UI_SCALE}px`}
      style:height={`${gridHeight * RECIPE_UI_SCALE}px`}
      style:grid-template-columns={`repeat(${dimensions.columns}, var(--slot-size))`}
      aria-label={label}
    >
      {#if showSlots}<SlotSurface
          width={gridWidth}
          height={gridHeight}
          slots={positions}
          {fluid}
        />{/if}
      {#each slots as slot (slot)}
        {@const ingredient = slotIngredients.get(slot)}
        {@const alternatives = ingredient?.alternatives ?? []}
        {@const frozen = touch.frozen(String(slot))}
        {@const alternativeIndex =
          frozen && alternatives.includes(frozen.id)
            ? alternatives.indexOf(frozen.id)
            : alternatives.length > 0
              ? $oreCycle % alternatives.length
              : 0}
        {@const displayId = alternatives[alternativeIndex] ?? ingredient?.id}
        {@const entry = touch.display(String(slot), displayId ? resolve(displayId) : undefined)}
        {#if ingredient && entry}
          <button
            class="ingredient"
            use:places.drag={{ entry, started: hideTooltip }}
            use:touch.action={{
              key: String(slot),
              entry,
              clearHover: hideTooltip,
              notes: ingredientTooltipNotes(ingredient, entry.kind === 'fluid', showChances),
              activate: (item) =>
                ingredient.ingredientGroupId
                  ? openGroupChooser(item.id, ingredient.ingredientGroupId)
                  : navigate(item.id, 'recipes'),
              hold: ingredient.ingredientGroupId
                ? (item) => openGroupChooser(item.id, ingredient.ingredientGroupId!)
                : undefined,
              navigate,
              places,
            }}
            style:left={positions ? `${positions[slot]!.pos[0] * RECIPE_UI_SCALE}px` : undefined}
            style:top={positions ? `${positions[slot]!.pos[1] * RECIPE_UI_SCALE}px` : undefined}
            data-item={entry.id}
            aria-label={ingredient.ingredientGroupId
              ? ingredientGroupLabel(ingredient, entry.name, alternativeIndex, alternatives.length)
              : entry.name}
            onpointerenter={(event) => showPointerTooltip(event, slot)}
            onpointermove={movePointerTooltip}
            onpointerleave={hideTooltip}
            onfocus={(event) => showFocusTooltip(event, slot)}
            onblur={hideTooltip}
            onclick={() =>
              ingredient.ingredientGroupId
                ? openGroupChooser(entry.id, ingredient.ingredientGroupId)
                : navigate(ingredient.id, 'recipes')}
            oncontextmenu={(event) => {
              event.preventDefault();
              if (ingredient.ingredientGroupId) {
                openGroupChooser(entry.id, ingredient.ingredientGroupId);
              } else navigate(ingredient.id, 'usages');
            }}
          >
            <ItemIcon {entry} size={18 * RECIPE_UI_SCALE} frame={false} />
            {#if !showChances && ingredient.amount === 0}
              <span class="chance non-consumable" aria-label="Not consumed">NC</span>
            {/if}
            {#if ingredient.ingredientGroupId}
              <span class="ore-count">
                +{alternatives.length}
              </span>
            {/if}
            {#if ingredient.amount !== undefined && ingredient.amount !== 0 && (ingredient.amount !== 1 || entry.kind === 'fluid')}
              <span
                class="amount"
                class:fluid-amount={entry.kind === 'fluid'}
                class:compact-amount={compactLabel(ingredient.amount, entry.kind === 'fluid')}
              >
                {displayAmount(ingredient.amount, entry.kind === 'fluid')}
              </span>
            {/if}
            {#if showChances && ingredient.chance !== undefined && ingredient.chance < 1}
              <span class="chance">{Number((ingredient.chance * 100).toFixed(2))}%</span>
            {/if}
          </button>
        {:else}
          <span
            class="empty-slot"
            aria-hidden="true"
            style:left={positions ? `${positions[slot]!.pos[0] * RECIPE_UI_SCALE}px` : undefined}
            style:top={positions ? `${positions[slot]!.pos[1] * RECIPE_UI_SCALE}px` : undefined}
          ></span>
        {/if}
      {/each}
    </div>
  </div>
{/if}

{#if !chooserOpen && tooltipEntry}
  <FloatingCatalogTooltip
    entry={tooltipEntry}
    notes={ingredientTooltipNotes(tooltipIngredient, tooltipEntry.kind === 'fluid', showChances)}
    x={tooltipX}
    y={tooltipY}
    action={tooltipGroupId
      ? mouseHint(
          tooltipIngredient?.ingredientGroupKind === 'oreDict'
            ? 'Click to choose current item or ore dictionary entry'
            : 'Click to choose current item or interchangeable ingredient group',
        )
      : mouseHint('Left-click: Recipes', 'Right-click: Usages', places)}
  />
{/if}

{#if chooserOpen && chosenItem && chosenGroup}
  <IngredientChoice
    item={chosenItem}
    group={chosenGroup}
    {choose}
    close={() => (chooserOpen = false)}
  />
{/if}

<style>
  .grid-wrap {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
  }
  .slot-grid {
    position: relative;
    display: grid;
    grid-auto-rows: var(--slot-size);
  }
  .slot-grid.positioned {
    display: block;
  }
  .positioned .ingredient,
  .positioned .empty-slot {
    position: absolute;
  }
  .ingredient {
    position: relative;
    isolation: isolate;
    width: var(--slot-size);
    height: var(--slot-size);
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
  }
  .ingredient:hover {
    filter: brightness(1.14);
    z-index: 1;
  }
  .empty-slot {
    position: relative;
    width: var(--slot-size);
    height: var(--slot-size);
  }
  .amount {
    position: absolute;
    right: 1px;
    bottom: 1px;
    z-index: 2;
    max-width: calc(var(--slot-size) - 2px);
    overflow: hidden;
    color: var(--color-text-strong);
    font:
      400 18px/18px Minecraft,
      monospace;
    letter-spacing: 0;
    white-space: nowrap;
    text-shadow:
      -1px 0 var(--black),
      1px 0 var(--black),
      0 -1px var(--black),
      0 1px var(--black),
      1px 1px var(--black);
  }
  .amount.fluid-amount {
    left: 1px;
    right: auto;
    font-size: 9px;
    line-height: 9px;
    text-align: left;
  }
  .amount.compact-amount {
    font-size: 9px;
    line-height: 9px;
  }
  .chance {
    position: absolute;
    left: 1px;
    top: 1px;
    z-index: 3;
    color: var(--gold-89);
    font:
      400 9px/9px Minecraft,
      monospace;
    text-shadow:
      -1px 0 var(--black),
      1px 0 var(--black),
      0 -1px var(--black),
      0 1px var(--black);
  }
  .ore-count {
    position: absolute;
    right: 1px;
    top: 1px;
    z-index: 2;
    max-width: 18px;
    overflow: hidden;
    color: var(--neutral-92);
    font:
      400 9px/9px Minecraft,
      monospace;
    white-space: nowrap;
    text-overflow: ellipsis;
    text-shadow: 1px 1px var(--black);
  }
</style>
