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

{#snippet card({ recipe }: TopicPanel)}
  {@const { shardId, record, ...drawn } = recipes.get(recipe)!}
  <div data-recipe={JSON.stringify({ shardId, record })}>
    <RecipeCard {...drawn} navigate={() => {}} {resolve} />
  </div>
{/snippet}

<h1>{content.heading}</h1>
<p>
  {content.summary}
  {#if content.runs}It runs recipes of the {@render links(content.runs)}.{/if}
</p>
{#if content.picture || content.showcase}
  <div class="showcase">
    {#if content.picture}
      {@const { src, width, height, alt, view } = content.picture}
      <figure class="nei-panel">
        <img src={`./${src}`} {width} {height} {alt} />
        <button class="mc-button" type="button" data-view={view}>View in 3D</button>
      </figure>
    {/if}
    {#if content.showcase}
      {@const { title, panel } = content.showcase}
      {@render card(panel)}
      <div class="caption">
        <h2>{title}</h2>
        <p>
          {@render ingredients(panel.inputs)}
          {#if panel.inputs.length && panel.outputs.length}<b>→</b>{/if}
          {@render ingredients(panel.outputs)}
        </p>
      </div>
    {/if}
  </div>
{/if}

{#each content.sections as section (section.title)}
  <details open>
    <summary
      ><h2>{section.title}</h2>
      {#if section.note}<small>{section.note}</small>{/if}</summary
    >
    {#if 'machines' in section}
      {#each section.panels as panel (panel.recipe)}
        <div class="recipe">
          {@render card(panel)}
          <ul>
            {#each panel.inputs as item, at (at)}<li>{@render ingredient(item)}</li>{/each}
            {#each panel.outputs as item, at (at)}<li>
                <b>→</b>
                {@render ingredient(item)}
              </li>{/each}
          </ul>
        </div>
      {/each}
      {#each section.machines as { machine, recipes }, at (at)}
        <div class="group">
          <h3>{@render link(machine)}</h3>
          <ul>
            {#each recipes as { inputs, outputs, stats }, row (row)}
              <li>
                <span
                  >{@render ingredients(inputs)}
                  {#if inputs.length && outputs.length}<b>→</b>{/if}
                  {@render ingredients(outputs)}</span
                >
                {#if stats.length}<small>{stats.join(' · ')}</small>{/if}
              </li>
            {/each}
          </ul>
        </div>
      {/each}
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
