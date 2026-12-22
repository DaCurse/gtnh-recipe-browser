<script lang="ts">
  import type { Snippet } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import RecipeCard from '../recipes/RecipeCard.svelte';
  import ItemIcon from '../items/ItemIcon.svelte';
  import type { CatalogEntry, Ingredient, Recipe, RecipeView } from '../types';
  let {
    recipes,
    inputs,
    targetId,
    entries,
    header,
    navigate,
  }: {
    recipes: Recipe[];
    /** What the person already has. */
    inputs: string[];
    targetId: string;
    entries: ReadonlyMap<string, CatalogEntry>;
    header: Snippet;
    navigate: (id: string, view: RecipeView) => void;
  } = $props();
  const accepts = (ingredient: Ingredient, id: string) =>
    ingredient.id === id || Boolean(ingredient.alternatives?.includes(id));
  const steps = $derived.by(() => {
    const available = new Set(inputs);
    return recipes.map((recipe, index) => {
      const extras: Ingredient[] = recipe.inputs.filter(
        (input) => !available.has(input.id) && !input.alternatives?.some((id) => available.has(id)),
      );
      for (const output of recipe.outputs)
        if ((output.chance ?? 1) > 0) {
          available.add(output.id);
          for (const id of output.alternatives ?? []) available.add(id);
        }
      // What this step is for: the result, or what a later step takes from it.
      const later = recipes.slice(index + 1).flatMap((next) => next.inputs);
      const used = recipe.outputs.filter((output) =>
        later.some((input) => accepts(input, output.id)),
      );
      const product =
        recipe.outputs.find((output) => accepts(output, targetId)) ??
        // An emptied cell often comes back beside the fluid that was made.
        used.find((output) => entries.get(output.id)?.kind === 'fluid') ??
        used[0] ??
        recipe.outputs[0];
      return { recipe, extras, product: product && entries.get(product.id) };
    });
  });
  const label = (id: string) => entries.get(id)?.name ?? id;
  /** Steps on screen now, marked in the overview. */
  const visible = new SvelteSet<number>();
  let stepList: HTMLOListElement;
  let overview: HTMLOListElement;
  $effect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const items = [...stepList.children];
    const observer = new IntersectionObserver(
      (changes) => {
        for (const { target, isIntersecting } of changes) {
          const index = items.indexOf(target);
          if (isIntersecting) visible.add(index);
          else visible.delete(index);
        }
      },
      { rootMargin: '-20% 0px' },
    );
    for (const item of items) observer.observe(item);
    return () => observer.disconnect();
  });
  // A chain taller than the screen: keep the current step inside its overview.
  $effect(() => {
    if (!visible.size) return;
    const row = overview.children[Math.min(...visible)] as HTMLElement;
    if (row.offsetTop < overview.scrollTop) overview.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > overview.scrollTop + overview.clientHeight)
      overview.scrollTop = row.offsetTop + row.offsetHeight - overview.clientHeight;
  });
  function show(index: number) {
    stepList.children[index]!.scrollIntoView({
      block: 'start',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }
</script>

<div class="route">
  <div class="side">
    {@render header()}
    <!-- On phones the steps already read top to bottom, so this shows only beside them. -->
    <ol class="chain-overview" aria-label="Steps in this route" bind:this={overview}>
      {#each steps as { recipe, product }, index (index)}
        <li>
          <button
            class:current={visible.has(index)}
            aria-current={visible.has(index) ? 'step' : undefined}
            onclick={() => show(index)}
          >
            <span class="number">{index + 1}</span>
            {#if product}<ItemIcon entry={product} size={32} frame={false} />{/if}
            <span class="made">{product?.name ?? recipe.type}<small>{recipe.type}</small></span>
          </button>
        </li>
      {/each}
    </ol>
  </div>
  <ol class="chain-steps" bind:this={stepList}>
    {#each steps as step, index (index)}
      <li>
        <h3>Step {index + 1}</h3>
        {#if step.extras.length}
          <p class="chain-extras">
            Also needs
            {#each step.extras as extra, extraIndex (`${extra.id}:${extraIndex}`)}{extraIndex > 0
                ? ', '
                : ''}<button onclick={() => navigate(extra.id, 'recipes')}>{label(extra.id)}</button
              >{extra.amount !== 0
                ? ''
                : step.extras.length === 1
                  ? ', which isn’t used up'
                  : ' (not used up)'}{/each}
          </p>
        {/if}
        <RecipeCard recipe={step.recipe} {navigate} resolve={(id) => entries.get(id)} />
      </li>
    {/each}
  </ol>
</div>

<style>
  ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .chain-overview {
    display: none;
  }
  .chain-steps {
    margin-top: 12px;
  }
  .chain-steps li {
    position: relative;
    padding: 0 0 28px 18px;
    border-left: 2px solid var(--color-border-strong);
    scroll-margin-top: 16px;
  }
  .chain-steps li::before {
    content: '';
    position: absolute;
    left: -6px;
    top: 7px;
    width: 10px;
    height: 10px;
    background: var(--color-border-strong);
  }
  .chain-steps li:last-child {
    border-color: transparent;
  }
  h3 {
    margin: 0 0 10px;
    font: 400 16px/24px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  .chain-extras {
    margin: -4px 0 12px;
    color: var(--color-text-subtle);
    font-size: var(--text-md);
    line-height: 1.6;
  }
  .chain-extras button {
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-text-secondary);
    font: inherit;
    text-align: left;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }
  .chain-extras button:hover {
    color: var(--color-text);
  }
  /*
   * With room to spare, the whole route stays on screen beside its recipes, so
   * earlier steps aren't forgotten while later ones scroll by.
   */
  @media (min-width: 1000px) {
    .route {
      display: grid;
      grid-template-columns: 340px minmax(0, 1fr);
      column-gap: 40px;
      align-items: start;
    }
    .side {
      position: sticky;
      top: 0;
      display: flex;
      flex-direction: column;
      max-height: calc(100dvh - 140px);
    }
    .chain-overview {
      position: relative;
      display: block;
      flex: 0 1 auto;
      min-height: 0;
      margin-top: 8px;
      overflow: auto;
      overscroll-behavior: contain;
      border: 2px solid var(--color-border);
      background: var(--color-surface-sunken);
      scrollbar-color: var(--color-border-strong) transparent;
    }
    .chain-overview li + li {
      border-top: 1px solid var(--color-border-subtle);
    }
    .chain-overview button {
      display: grid;
      grid-template-columns: 18px 32px minmax(0, 1fr);
      align-items: center;
      gap: 10px;
      width: 100%;
      min-height: 52px;
      padding: 6px 10px 6px 8px;
      border: 0;
      border-left: 4px solid transparent;
      background: none;
      color: var(--color-text-muted);
      font: 400 14px/20px var(--font-pixel);
      text-align: left;
      text-shadow: 1px 1px var(--mc-text-shadow);
      cursor: pointer;
    }
    .chain-overview button:hover {
      background: var(--color-surface-raised);
    }
    .chain-overview button:focus-visible {
      outline-offset: -2px;
    }
    .chain-overview .current {
      border-left-color: var(--color-selected);
      color: var(--color-text);
    }
    .number {
      color: var(--color-text-subtle);
      text-align: right;
    }
    .made {
      grid-column: 3;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    small {
      display: block;
      color: var(--color-text-subtle);
      font: 400 var(--text-sm) / 16px var(--font-sans);
      text-shadow: none;
    }
    .chain-steps {
      margin-top: 0;
    }
  }
</style>
