<script lang="ts">
  import { trackEvent } from '../analytics';
  import ItemIcon from '../items/ItemIcon.svelte';
  import ChoiceRow from './ChoiceRow.svelte';
  import RecipeCard from '../recipes/RecipeCard.svelte';
  import { fadeOverflow } from '../ui/fadeOverflow';
  import type { RecipeChoice } from './recipeChoices';
  import type { CatalogEntry, Ingredient, Recipe, RecipeView } from '../types';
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
  const uid = $props.id();
  /** The recipe that the person picked. More can arrive before and after it. */
  let picked = $state('');
  const choice = $derived(
    choices.find(({ batches }) => batches.flat().some(({ recipe }) => recipe.id === picked)) ??
      choices[0]!,
  );
  /** The picked recipe with its other batch sizes. */
  const batches = $derived(
    choice.batches.find((sizes) => sizes.some(({ recipe }) => recipe.id === picked)) ??
      choice.batches[0]!,
  );
  const recipe = $derived(
    (batches.find(({ recipe }) => recipe.id === picked) ?? batches[0]!).recipe,
  );
  /** How many buttons show at first, and how many more each time. */
  const SHOWN = 4;
  const MORE = 24;
  let choicesShown = $state(SHOWN);
  let swapsShown = $state<{ of: string; count: number }>();
  /** An ingredient as a player knows it. A group goes by its first item. */
  const entryOf = ({ id, alternatives = [] }: Ingredient) =>
    entries.get(alternatives.find((member) => entries.has(member)) ?? id);
  interface Option {
    recipe: Recipe;
    ingredients: Ingredient[];
    text?: string;
  }
  const title = $derived.by(() => {
    if (!wanted) return 'Makes';
    return choices.every(({ recycles }) => recycles) ? 'Recycled from' : 'Made with';
  });
  /** The only row goes by the same words, whichever ingredient it is about. */
  const swapsTitle = $derived.by(() => {
    if (!wanted) return 'From';
    return choices.length > 1 ? 'And' : title;
  });
  const swaps = $derived(
    choice.recipes.map((recipe, index): Option => ({ recipe, ingredients: choice.swaps[index]! })),
  );
  function pick(row: string, number: number, { recipe }: Option, button: HTMLElement) {
    if (button.ariaPressed !== 'true')
      trackEvent('finder_choice_picked', { row, number, machine, wanted });
    picked = recipe.id;
    // It can stick out of a row that scrolls sideways.
    button.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }
</script>

{#snippet row(
  key: string,
  title: string,
  options: Option[],
  count: number,
  selected: (option: Option) => boolean,
  more: () => void,
)}
  {@const shown =
    options.length <= count + 1
      ? options
      : options.filter((option, index) => index < count || selected(option))}
  {@const id = `${uid}-${key}`}
  <div class="switch">
    <h3 {id}>{title}</h3>
    <div class="strip" use:fadeOverflow>
      <ChoiceRow labelledby={id}>
        {#each shown as option (option.recipe.id)}
          {@const entry = option.ingredients[0] && entryOf(option.ingredients[0])}
          <button
            class="mc-button small wrap"
            aria-pressed={selected(option)}
            onclick={(event) => pick(key, options.indexOf(option) + 1, option, event.currentTarget)}
          >
            {#if entry}<ItemIcon {entry} size={32} />{/if}
            <span
              >{option.text ||
                option.ingredients.map((own) => entryOf(own)?.name ?? own.id).join(' + ') ||
                'Another recipe'}</span
            >
          </button>
        {/each}
        {#if shown.length < options.length}
          <button class="mc-button small" onclick={more}
            >{(options.length - shown.length).toLocaleString()} more</button
          >
        {/if}
      </ChoiceRow>
    </div>
  </div>
{/snippet}

<section class="machine-recipes" aria-label={machine}>
  {#if choices.length > 1}
    {@render row(
      'choices',
      title,
      choices.map(({ recipes, names }) => ({ recipe: recipes[0]!, ingredients: names })),
      choicesShown,
      (option) => option.recipe.id === choice.recipes[0]!.id,
      () => (choicesShown += MORE),
    )}
  {/if}
  {#if swaps.length > 1}
    {@const count = swapsShown?.of === choice.recipes[0]!.id ? swapsShown.count : SHOWN}
    <!-- Another choice has other swaps, which start from the first again. -->
    {#key choice.recipes[0]!.id}
      {@render row(
        'swaps',
        swapsTitle,
        swaps,
        count,
        (option) => option.recipe === batches[0]!.recipe,
        () => (swapsShown = { of: choice.recipes[0]!.id, count: count + MORE }),
      )}
    {/key}
  {/if}
  {#if batches.length > 1}
    {@render row(
      'batches',
      'Batch',
      batches.map(({ recipe, times }) => ({ recipe, ingredients: [], text: `${times}×` })),
      batches.length,
      (option) => option.recipe.id === recipe.id,
      () => {},
    )}
  {/if}
  {#key recipe.id}<RecipeCard {recipe} {navigate} resolve={(id) => entries.get(id)} />{/key}
</section>

<style>
  .machine-recipes {
    min-width: 0;
    margin-bottom: 14px;
  }
  .machine-recipes:has(:global(.card.wide)) {
    grid-column: 1 / -1;
  }
  h3 {
    margin: 0;
    color: var(--color-text-muted);
    font: 400 var(--text-sm) / 16px var(--font-sans);
  }
  .switch {
    margin-bottom: 12px;
  }
  /* On phones each row takes one line, so that the recipes lead and not their buttons. */
  @media (max-width: 520px) {
    .switch {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      align-items: center;
      gap: 6px;
      margin-bottom: 4px;
    }
    .strip {
      overflow-x: auto;
      /* Room for the outline of a focused button. */
      padding: 4px;
      scrollbar-width: none;
    }
    .strip > :global(.choices) {
      display: flex;
      flex-wrap: nowrap;
      width: max-content;
      margin: 0;
    }
    .strip :global(.mc-button) {
      flex: none;
      scroll-margin-inline: 40px;
    }
    /* Long names take two lines, so that the next button shows too. */
    .strip :global(.mc-button > span:last-child) {
      max-width: 215px;
      margin-right: 8px;
    }
  }
</style>
