<script lang="ts">
  import type { TopicContent, TopicIngredient, TopicLink } from './topicContent';

  let { content }: { content: TopicContent } = $props();
</script>

{#snippet link({ name, href }: TopicLink)}{#if href}<a {href}>{name}</a>{:else}{name}{/if}{/snippet}

{#snippet links(list: TopicLink[])}{#each list as item, index (index)}{index
      ? ', '
      : ''}{@render link(item)}{/each}{/snippet}

{#snippet ingredients(
  list: TopicIngredient[],
)}{#each list as { goods, amount, notes }, index (index)}{index ? ' + ' : ''}{amount
      ? `${amount}\u00a0`
      : ''}{@render link(goods)}{notes.length ? ' ' : ''}{#if notes.length}<small
        >({notes.join(', ')})</small
      >{/if}{/each}{/snippet}

<h1>{content.heading}</h1>
<p>{content.summary}</p>
{#if content.picture}
  {@const { src, width, height, alt, view } = content.picture}
  <figure class="nei-panel">
    <img src={`./${src}`} {width} {height} {alt} />
    <button class="mc-button" type="button" data-view={view}>View in 3D</button>
  </figure>
{/if}

{#each content.sections as section (section.title)}
  <details open>
    <summary
      ><h2>{section.title}</h2>
      {#if section.note}<small>{section.note}</small>{/if}</summary
    >
    {#if 'machines' in section}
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
              >{#each row as cell, column (column)}<td
                  >{#if cell.links}{@render links(cell.links)}{/if}{#if cell.symbol}<span
                      class="symbol"
                      >{#each cell.symbol.split(/(?<=^[^:]*:)/) as word, index (index)}{#if index}<wbr
                          />{/if}{word}{/each}</span
                    >{/if}{cell.amount ?? ''}{cell.text ?? ''}</td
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
  </details>
{/each}
