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
      ? `${amount} `
      : ''}{@render link(goods)}{notes.length ? ' ' : ''}{#if notes.length}<small
        >({notes.join(', ')})</small
      >{/if}{/each}{/snippet}

{#each content.sections as section, index (section.title)}
  <details open={!section.folded}>
    <summary><h2>{section.title}</h2></summary>
    <!-- A link to something inside opens the section. -->
    <div id="s{index + 1}">
      {#if section.note}<p class="note">{section.note}</p>{/if}
      {#if 'machines' in section}
        {#each section.machines as { machine, recipes }, at (at)}
          <h3>{@render link(machine)}</h3>
          <ul>
            {#each recipes as { inputs, outputs, stats }, row (row)}
              <li>
                {@render ingredients(inputs)}
                {#if inputs.length && outputs.length}<b>→</b>{/if}
                {@render ingredients(outputs)}
                {#if stats.length}<small>{stats.join(' · ')}</small>{/if}
              </li>
            {/each}
          </ul>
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
                        class="symbol">{cell.symbol}</span
                      >{/if}{cell.amount ?? ''}{cell.text ?? ''}</td
                  >{/each}</tr
              >
            {/each}
          </tbody>
        </table>
      {:else}
        {#each section.lists as { title, links: list, left }, at (at)}
          {#if title}<h3>{@render link(title)}</h3>{/if}
          <p>
            {@render links(list)}{left ? ` and ${left.toLocaleString('en-US')} more` : ''}
          </p>
        {/each}
      {/if}
    </div>
  </details>
{/each}
