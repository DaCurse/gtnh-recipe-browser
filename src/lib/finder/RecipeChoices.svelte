<script lang="ts">
  import { trackEvent } from '../analytics';
  import RecipeCard from '../recipes/RecipeCard.svelte';
  import { fadeOverflow } from '../ui/fadeOverflow';
  import WayIcon from './WayIcon.svelte';
  import { recipeOptions, type RecipeChoice, type RecipeOption } from './recipeChoices';
  import type { CatalogEntry, Ingredient, RecipeView } from '../types';
  let {
    machine,
    choices,
    wanted,
    entries,
    navigate,
  }: {
    machine: string;
    choices: RecipeChoice[];
    /** Whether the person asked how to get something, not what it is used for. */
    wanted: boolean;
    entries: ReadonlyMap<string, CatalogEntry>;
    navigate: (id: string, view: RecipeView) => void;
  } = $props();
  const options = $derived(recipeOptions(choices));
  /** The recipe that the person picked. More can arrive before and after it. */
  let picked = $state('');
  const option = $derived(options.find(({ recipe }) => recipe.id === picked) ?? options[0]!);
  /** How many show at first, which is more than fit, and how many more once the end is near. */
  const SOME = 32;
  let count = $state(SOME);
  /** An ingredient as a player knows it. A group goes by its first item. */
  const entryOf = ({ id, alternatives = [] }: Ingredient) =>
    entries.get(alternatives.find((member) => entries.has(member)) ?? id);
  const label = ({ ingredients, times }: RecipeOption) =>
    (ingredients.map((own) => entryOf(own)?.name ?? own.id).join(' + ') || 'Another recipe') +
    (times > 1 ? ` (${times}×)` : '');
  function pick(chosen: RecipeOption, button: HTMLElement) {
    if (chosen !== option)
      trackEvent('finder_choice_picked', {
        row: chosen.kind,
        number: options.indexOf(chosen) + 1,
        machine,
        wanted,
      });
    picked = chosen.recipe.id;
    // It can stick out of the row.
    button.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }
</script>

<section class="machine-recipes" aria-label={machine}>
  {#if options.length > 1}
    <div
      class="strip"
      role="group"
      aria-label={`${machine} recipes`}
      use:fadeOverflow
      onscroll={({ currentTarget: { scrollLeft, clientWidth, scrollWidth } }) => {
        if (scrollLeft + 2 * clientWidth > scrollWidth)
          count = Math.min(count + SOME, options.length);
      }}
    >
      <div class="row">
        {#each options.slice(0, count) as one (one.recipe.id)}
          {@const [entry, other] = one.ingredients.flatMap((own) => entryOf(own) ?? [])}
          <button
            class="mc-button icon-button"
            title={label(one)}
            aria-label={label(one)}
            aria-pressed={one === option}
            onclick={(event) => pick(one, event.currentTarget)}
          >
            {#if entry}<WayIcon {entry} machine={other} frame={false} />{:else}?{/if}
            {#if one.times > 1}<span class="times" aria-hidden="true">{one.times}×</span>{/if}
          </button>
        {/each}
      </div>
    </div>
  {/if}
  {#key option.recipe.id}<RecipeCard
      recipe={option.recipe}
      {navigate}
      resolve={(id) => entries.get(id)}
    />{/key}
</section>

<style>
  .machine-recipes {
    min-width: 0;
    margin-bottom: 14px;
  }
  .machine-recipes:has(:global(.card.wide)) {
    grid-column: 1 / -1;
  }
  .strip {
    max-width: 550px;
    margin-bottom: 4px;
    /* Room for the outline of a focused button. */
    padding: 4px;
    overflow-x: auto;
    scrollbar-color: var(--color-border-strong) transparent;
    scrollbar-width: thin;
  }
  .row {
    display: flex;
    gap: 4px;
    width: max-content;
  }
  .row > button {
    position: relative;
    width: 44px;
    height: 44px;
    scroll-margin-inline: 48px;
  }
  .row > button[aria-pressed='true']::after {
    content: '';
    position: absolute;
    inset: -4px;
    border: 2px solid var(--color-selected);
    pointer-events: none;
  }
  /* Like the size of a stack. */
  .times {
    position: absolute;
    left: 1px;
    top: -1px;
    font: 400 12px/16px var(--font-pixel);
  }
  @media (pointer: coarse) {
    .strip {
      scrollbar-width: none;
    }
  }
</style>
