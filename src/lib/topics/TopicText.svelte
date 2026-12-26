<script lang="ts">
  import ItemIcon from '../items/ItemIcon.svelte';
  import RecipeCard from '../recipes/RecipeCard.svelte';
  import type { CatalogEntry } from '../types';
  import type {
    DrawnRecipe,
    TopicContent,
    TopicIngredient,
    TopicLink,
    TopicPanel,
  } from './topicContent';

  let {
    content,
    recipes,
    resolve,
  }: {
    content: TopicContent;
    /** The recipes of the panels, by their place in the dataset. */
    recipes: ReadonlyMap<number, DrawnRecipe>;
    resolve: (id: string) => CatalogEntry | undefined;
  } = $props();
</script>

{#snippet link({ name, href }: TopicLink)}{#if href}<a {href}>{name}</a>{:else}{name}{/if}{/snippet}

{#snippet links(list: TopicLink[])}{#each list as item, index (index)}{index
      ? ', '
      : ''}{@render link(item)}{/each}{/snippet}

{#snippet ingredient({ goods, amount, notes }: TopicIngredient)}{amount
    ? `${amount}\u00a0`
    : ''}{@render link(goods)}{notes.length ? ' ' : ''}{#if notes.length}<small
      >({notes.join(', ')})</small
    >{/if}{/snippet}

{#snippet ingredients(list: TopicIngredient[])}{#each list as item, index (index)}{index
      ? ' + '
      : ''}{@render ingredient(item)}{/each}{/snippet}

{#snippet symbol(id: string)}<span class="symbol"
    >{#each id.split(/(?<=^[^:]*:)/) as word, index (index)}{#if index}<wbr
        />{/if}{word}{/each}</span
  >{/snippet}

{#snippet caption(list: TopicIngredient[])}{list
    .map(
      ({ goods, amount, notes }) =>
        `${amount ? `${amount}\u00a0` : ''}${goods.name}${notes.length ? ` (${notes.join(', ')})` : ''}`,
    )
    .join(' + ')}{/snippet}

{#snippet card({ recipe, machine, inputs, outputs }: TopicPanel, title?: string)}
  {@const { shardId, record, ...drawn } = recipes.get(recipe)!}
  <figure class="recipe">
    <div data-recipe={JSON.stringify({ shardId, record })}>
      <RecipeCard {...drawn} navigate={() => {}} {resolve} />
    </div>
    <figcaption>
      {#if title}<h2>{title}</h2>{/if}
      {machine.name}: {@render caption(inputs)}
      {#if inputs.length && outputs.length}→{/if}
      {@render caption(outputs)}
    </figcaption>
  </figure>
{/snippet}

<h1>{content.heading}</h1>
<p>
  {content.summary}
  {#if content.runs}It runs recipes of the {@render links(content.runs)}.{/if}
</p>
{#if content.picture || content.showcase}
  <div class="panels">
    {#if content.picture}
      {@const { src, width, height, alt, view } = content.picture}
      <figure class="picture nei-panel">
        <img src={`./${src}`} {width} {height} {alt} />
        <button class="mc-button" type="button" data-view={view}>View in 3D</button>
      </figure>
    {/if}
    {#each content.showcase?.panels as panel, at (panel.recipe)}
      {@render card(panel, at ? undefined : content.showcase!.title)}
    {/each}
  </div>
{/if}

{#each content.sections as section (section.title)}
  <details open>
    <summary
      ><h2>{section.title}</h2>
      {#if section.note}<small>{section.note}</small>{/if}</summary
    >
    {#if 'panels' in section}
      {#if section.panels.length}
        <div class="panels">
          {#each section.panels as panel (panel.recipe)}{@render card(panel)}{/each}
        </div>
      {/if}
      {#if section.more.length}
        <details class="more">
          <summary
            >{section.more.length} more {section.more.length > 1 ? 'recipes' : 'recipe'}</summary
          >
          <div class="panels">
            {#each section.more as { recipe, machine, inputs, outputs } (recipe)}
              {@const { shardId, record } = recipes.get(recipe)!}
              <figure class="recipe">
                <div class="nei-panel" data-recipe={JSON.stringify({ shardId, record })}></div>
                <figcaption>
                  {@render link(machine)}: {@render ingredients(inputs)}
                  {#if inputs.length && outputs.length}→{/if}
                  {@render ingredients(outputs)}
                </figcaption>
              </figure>
            {/each}
          </div>
        </details>
      {/if}
    {:else if 'rows' in section}
      <table>
        <thead>
          <tr
            >{#each section.columns as column (column)}<th scope="col">{column}</th>{/each}</tr
          >
        </thead>
        <tbody>
          {#each section.rows as row, at (at)}
            <tr
              >{#each row as cell, column (column)}<td class:icon={cell.icon}
                  >{#if cell.icon}<ItemIcon
                      entry={resolve(cell.icon)!}
                      size={36}
                    />{/if}{#if cell.links}{@render links(
                      cell.links,
                    )}{/if}{#if cell.symbol}{@render symbol(cell.symbol)}{/if}{cell.amount ??
                    ''}{cell.text ?? ''}</td
                >{/each}</tr
            >
          {/each}
        </tbody>
      </table>
    {:else}
      {#each section.lists as { title, links: list, left }, at (at)}
        {#if title}
          <div class="group">
            <h3>{@render link(title)}</h3>
            <p>
              {@render links(list)}{left ? ` and ${left.toLocaleString('en-US')} more` : ''}
            </p>
          </div>
        {:else}
          <ul class="columns">
            {#each list as item, index (index)}<li>{@render link(item)}</li>{/each}
          </ul>
        {/if}
      {/each}
    {/if}
    {#each section.extras as { title, note, lines }, at (at)}
      <div class="group">
        <h3>{title}</h3>
        <ul>
          {#each lines as { label, links: list, text, symbol: id }, row (row)}
            <li>
              <span
                >{#if label}{label}{list || text ? ': ' : ' '}{/if}{#if list}{@render links(
                    list,
                  )}{/if}{text ?? ''}{#if id}{@render symbol(id)}{/if}</span
              >
            </li>
          {/each}
          {#if note}<li><small>{note}</small></li>{/if}
        </ul>
      </div>
    {/each}
  </details>
{/each}
{#if content.related.length}
  <p class="related">See also {@render links(content.related)}.</p>
{/if}
