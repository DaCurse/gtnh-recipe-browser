<script lang="ts">
  import ItemIcon from '../items/ItemIcon.svelte';
  import RecipeCard from '../recipes/RecipeCard.svelte';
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
    choices.find((choice) => choice.recipes.some(({ id }) => id === picked)) ?? choices[0]!,
  );
  const recipe = $derived(choice.recipes.find(({ id }) => id === picked) ?? choice.recipes[0]!);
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
  }
  const swaps = $derived(
    choice.recipes.map((recipe, index): Option => ({ recipe, ingredients: choice.swaps[index]! })),
  );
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
  <h3 {id}>{title}</h3>
  <div class="choices" role="group" aria-labelledby={id}>
    {#each shown as option (option.recipe.id)}
      {@const entry = option.ingredients[0] && entryOf(option.ingredients[0])}
      <button
        class="mc-button small wrap"
        aria-pressed={selected(option)}
        onclick={() => (picked = option.recipe.id)}
      >
        {#if entry}<ItemIcon {entry} size={32} />{/if}
        <span
          >{option.ingredients.map((own) => entryOf(own)?.name ?? own.id).join(' + ') ||
            'Another way'}</span
        >
      </button>
    {/each}
    {#if shown.length < options.length}
      <button class="mc-button small" onclick={more}
        >{(options.length - shown.length).toLocaleString()} more</button
      >
    {/if}
  </div>
{/snippet}

<section class="machine-recipes" aria-label={machine}>
  {#if choices.length > 1}
    {@render row(
      'choices',
      `${machine} makes${wanted ? ' it from' : ''}`,
      choices.map(({ recipes, names }) => ({ recipe: recipes[0]!, ingredients: names })),
      choicesShown,
      (option) => option.recipe.id === choice.recipes[0]!.id,
      () => (choicesShown += MORE),
    )}
  {/if}
  {#if swaps.length > 1}
    {@const count = swapsShown?.of === choice.recipes[0]!.id ? swapsShown.count : SHOWN}
    {@render row(
      'swaps',
      wanted ? 'With' : 'From',
      swaps,
      count,
      (option) => option.recipe.id === recipe.id,
      () => (swapsShown = { of: choice.recipes[0]!.id, count: count + MORE }),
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
  .choices {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 6px 0 12px;
  }
  @media (max-width: 520px) {
    .choices {
      display: grid;
      grid-template-columns: 1fr 1fr;
    }
  }
  .choices .mc-button {
    min-height: 40px;
    text-align: left;
  }
  .choices span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>
