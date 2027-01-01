<script lang="ts">
  import type { Snippet } from 'svelte';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import RecipeCard from '../recipes/RecipeCard.svelte';
  import WayIcon from './WayIcon.svelte';
  import { COLLECTED } from './chainSources';
  import type { ChainReference, ChainReplacement } from './recipeChain';
  import type { CatalogEntry, Ingredient, Recipe, RecipeView } from '../types';
  let {
    recipes,
    references = [],
    inputs,
    targetId,
    entries,
    header,
    origin,
    machineIcon,
    navigate,
    make,
    follow,
    load,
    switched,
    failure,
  }: {
    recipes: Recipe[];
    /** Where each recipe came from in the search, with what can take its place. */
    references?: ChainReference[];
    /** What the person already has. */
    inputs: string[];
    targetId: string;
    entries: ReadonlyMap<string, CatalogEntry>;
    header: Snippet;
    /** Where the start is found, if the route is to begin with that. */
    origin?: { entry?: CatalogEntry; machine?: CatalogEntry; page: Snippet };
    machineIcon: (typeId?: string) => CatalogEntry | undefined;
    navigate: (id: string, view: RecipeView) => void;
    /** Looks for routes to something that this one takes from outside. */
    make: (id: string) => void;
    /** Looks for the routes that are made of something which this one only takes too. */
    follow: (id: string) => void;
    load: (reference: ChainReplacement) => Promise<Recipe>;
    switched: (step: number, from: string, to: string) => void;
    failure: (error: unknown) => void;
  } = $props();
  const uid = $props.id();
  const accepts = (ingredient: Ingredient, id: string) =>
    ingredient.id === id || Boolean(ingredient.alternatives?.includes(id));
  const key = $derived(references.findIndex((reference) => reference.key));
  /** Steps that the person switched to another machine. */
  const chosen = new SvelteMap<number, ChainReplacement & { recipe: Recipe }>();
  const failed = new SvelteSet<number>();
  /** The last switch of each step, so that a slow one doesn't undo it. */
  const wanted = new Map<number, ChainReplacement | undefined>();
  async function use(index: number, replacement?: ChainReplacement) {
    const machine = (of?: ChainReplacement) => of?.machine ?? recipes[index]!.type;
    const previous = wanted.get(index);
    if (replacement !== previous) switched(index + 1, machine(previous), machine(replacement));
    wanted.set(index, replacement);
    failed.delete(index);
    if (!replacement) {
      chosen.delete(index);
      return;
    }
    try {
      const recipe = await load(replacement);
      if (wanted.get(index) === replacement) chosen.set(index, { ...replacement, recipe });
    } catch (error) {
      failure(error);
      if (wanted.get(index) === replacement) failed.add(index);
    }
  }
  const steps = $derived.by(() => {
    const available = new Set(inputs);
    return recipes.map((own, index) => {
      const { recipe = own, carried = [] } = chosen.get(index) ?? {};
      const has = (id: string) => available.has(id) || carried.includes(id);
      const extras = new Map<string, Ingredient>();
      for (const input of recipe.inputs)
        if (!has(input.id) && !input.alternatives?.some(has))
          if (!extras.get(input.id)?.amount) extras.set(input.id, input);
      // Another machine gives whatever the route goes on with, and sometimes different leftovers.
      for (const output of new Set([...own.outputs, ...recipe.outputs]))
        if ((output.chance ?? 1) > 0) {
          available.add(output.id);
          for (const id of output.alternatives ?? []) available.add(id);
        }
      // What this step is for: the result, or what a later step takes from it.
      const later = recipes.slice(index + 1).flatMap((next) => next.inputs);
      const used = own.outputs.filter((output) => later.some((input) => accepts(input, output.id)));
      const product =
        own.outputs.find((output) => accepts(output, targetId)) ??
        // An emptied cell often comes back beside the fluid that was made.
        used.find((output) => entries.get(output.id)?.kind === 'fluid') ??
        used[0] ??
        own.outputs[0];
      return { recipe, extras: [...extras.values()], product: product && entries.get(product.id) };
    });
  });
  /** What the whole route takes from outside, with what it only borrows, such as molds, at the end. */
  const extras = $derived.by(() => {
    const all = new Map<string, Ingredient>();
    for (const extra of steps.flatMap(({ extras }) => extras))
      if ((all.get(extra.id) ?? { amount: 0 }).amount === 0) all.set(extra.id, extra);
    const kept = ({ amount }: Ingredient) => +(amount === 0);
    return [...all.values()].sort((one, other) => kept(one) - kept(other));
  });
  /** A programmed circuit only tells a machine what to make. Nobody looks for a way to one. */
  const SETTING = /^i:gregtech:gt\.integrated_circuit:/;
  /** An ingredient as a player knows it. A group goes by its first item. */
  function shown({ id, amount, alternatives = [] }: Ingredient) {
    const members = alternatives.filter((member) => entries.has(member));
    const entry = entries.get(members[0] ?? id);
    const others = members.length - 1;
    const collected = COLLECTED.get(entry?.id ?? id);
    const machine = collected && entries.get(collected.machine);
    const place = collected?.place && entries.get(collected.place);
    const notes = [
      ...(others > 0 ? [`Or ${others} ${others === 1 ? 'other' : 'others'}`] : []),
      ...(amount === 0 ? ['Not used up'] : []),
      ...(machine
        ? [machine.name + (place ? ` in the ${place.name.replace(/^The /, '')}` : '')]
        : []),
    ];
    return { entry, machine, name: entry?.name ?? id, note: notes.join(' · ') };
  }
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
  /** Finding the start comes before the first step. */
  const offset = $derived(origin ? 1 : 0);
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
      {#if origin}
        <li>
          <button
            class="row"
            class:current={visible.has(0)}
            aria-current={visible.has(0) ? 'step' : undefined}
            onclick={() => show(0)}
          >
            <span class="number"></span>
            {#if origin.entry}
              <WayIcon entry={origin.entry} machine={origin.machine} frame={false} />
            {/if}
            <span class="made">{origin.entry?.name}<small>Where to find it</small></span>
          </button>
        </li>
      {/if}
      {#each steps as { recipe, product }, index (index)}
        <li>
          <button
            class="row"
            class:current={visible.has(index + offset)}
            aria-current={visible.has(index + offset) ? 'step' : undefined}
            onclick={() => show(index + offset)}
          >
            <span class="number">{index + 1}</span>
            {#if product}
              <WayIcon entry={product} machine={machineIcon(recipe.typeId)} frame={false} />
            {/if}
            <span class="made">{product?.name ?? recipe.type}<small>{recipe.type}</small></span>
            {#if index === key}<span class="mark" role="img" aria-label="Key step"></span>{/if}
          </button>
        </li>
      {/each}
    </ol>
  </div>
  <div>
    <ol class="chain-steps" bind:this={stepList}>
      {#if origin}
        <li class="origin">
          <h3>Find {origin.entry?.name}</h3>
          {@render origin.page()}
        </li>
      {/if}
      {#each steps as step, index (index)}
        <li class:key={index === key}>
          <h3>
            Step {index + 1}
          </h3>
          {#if references[index]?.alsoIn}
            {@const machine = chosen.get(index)?.machine}
            <div class="machines" role="group" aria-label={`Machine for step ${index + 1}`}>
              <button
                class="mc-button small wrap"
                aria-pressed={!machine}
                onclick={() => use(index)}>{recipes[index]!.type}</button
              >
              {#each references[index].alsoIn as other (other.machine)}
                <button
                  class="mc-button small wrap"
                  aria-pressed={machine === other.machine}
                  onclick={() => use(index, other)}>{other.machine}</button
                >
              {/each}
            </div>
            {#if failed.has(index)}
              <p class="failed" role="status">That recipe didn’t load. Try again.</p>
            {/if}
          {/if}
          <RecipeCard recipe={step.recipe} {navigate} resolve={(id) => entries.get(id)} />
        </li>
      {/each}
    </ol>
    {#if extras.length}
      <section class="chain-extras" aria-labelledby={`${uid}-extras`}>
        <h3 id={`${uid}-extras`}>Also needs</h3>
        <ul>
          {#each extras as extra (extra.id)}
            {@const { entry, machine, name, note } = shown(extra)}
            <li>
              <button class="row" onclick={() => navigate(extra.id, 'recipes')}>
                {#if entry}<WayIcon {entry} {machine} frame={false} />{/if}
                <span class="made"
                  >{name}{#if note}<small>{note}</small>{/if}</span
                >
              </button>
              {#if entry && !SETTING.test(entry.id)}
                {#if extra.amount !== 0}
                  <button
                    class="mc-button small"
                    aria-label={`Through ${name}`}
                    onclick={() => follow(entry.id)}>Through</button
                  >
                {/if}
                <button
                  class="mc-button small"
                  aria-label={`Routes to ${name}`}
                  onclick={() => make(entry.id)}>Routes</button
                >
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  </div>
</div>

<style>
  ol,
  ul {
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
  .chain-steps > li {
    position: relative;
    padding: 0 0 28px 18px;
    border-left: 2px solid var(--color-border-strong);
    scroll-margin-top: 16px;
  }
  .chain-steps > li::before {
    content: '';
    position: absolute;
    left: -6px;
    top: 7px;
    width: 10px;
    height: 10px;
    background: var(--color-border-strong);
  }
  /* The step that makes the output's material, which the others lead to or only shape. */
  .chain-steps > .key::before,
  .mark {
    background: var(--color-text);
    transform: rotate(45deg);
  }
  .chain-steps > .key::before {
    left: -8px;
    top: 5px;
    width: 14px;
    height: 14px;
  }
  .chain-steps > li:last-child {
    border-color: transparent;
  }
  h3 {
    margin: 0 0 10px;
    font: 400 16px/24px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 52px;
    padding: 6px 10px;
    border: 0;
    background: none;
    color: var(--color-text-muted);
    font: 400 14px/20px var(--font-pixel);
    text-align: left;
    text-shadow: 1px 1px var(--mc-text-shadow);
    cursor: pointer;
  }
  .row:hover {
    background: var(--color-surface-raised);
  }
  .row:focus-visible {
    outline-offset: -2px;
  }
  .made {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  small {
    display: block;
    color: var(--color-text-subtle);
    font: 400 var(--text-sm) / 16px var(--font-sans);
    text-shadow: none;
  }
  .chain-extras {
    max-width: 566px;
    padding-left: 20px;
  }
  .machines {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 12px;
  }
  .failed {
    margin: -4px 0 12px;
    color: var(--color-danger);
    font-size: var(--text-sm);
  }
  /* The gaps between the rows are their dividers. */
  .chain-extras ul {
    display: grid;
    gap: 1px;
    border: 2px solid var(--color-border);
    background: var(--color-border-subtle);
  }
  .chain-extras li {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    padding-right: 8px;
    background: var(--color-surface-sunken);
  }
  .chain-extras .mc-button {
    flex: none;
  }
  .chain-extras .row {
    flex: 1 1 0;
    min-width: 0;
    height: 100%;
    color: var(--color-text);
  }
  @media (max-width: 520px) {
    .chain-extras {
      padding-left: 0;
    }
    .chain-extras li {
      gap: 0;
      padding-right: 4px;
    }
    .chain-extras .row {
      gap: 8px;
      padding-inline: 8px 4px;
    }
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
      /* Its tooltip goes over the steps. */
      z-index: 1;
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
    .chain-overview .row {
      display: grid;
      grid-template-columns: 18px 32px minmax(0, 1fr) auto;
      padding-left: 8px;
      border-left: 4px solid transparent;
    }
    .chain-overview .current {
      border-left-color: var(--color-selected);
      color: var(--color-text);
    }
    .number {
      color: var(--color-text-subtle);
      text-align: right;
    }
    .chain-overview .made {
      grid-column: 3;
    }
    .mark {
      grid-column: 4;
      width: 10px;
      height: 10px;
      margin-right: 6px;
    }
    .chain-steps {
      margin-top: 0;
    }
  }
</style>
