<script lang="ts">
  import { blockColors } from './blockColors';
  import { parseSearchExpression } from './searchSyntax';
  import Window from '../ui/Window.svelte';
  let { close, opener }: { close: () => void; opener?: HTMLElement } = $props();
  const examples: Array<[string, string]> = [
    ['~lightblue', 'Find blocks with a substantial amount of this color in their icon.'],
    ['@gregtech', 'Limit results to a mod.'],
    ['#voltage', 'Search item tooltip text.'],
    ['$ingotIron', 'Search ore-dictionary names.'],
    ['&minecraft:stone', 'Search an item or fluid identifier.'],
    ['hammer !rubber', 'Exclude a match with ! or -. Prefixes work too: !@minecraft.'],
    ['iron | copper', 'Match either side. Spaces within each side require all terms.'],
    ['"iron ingot"', 'Keep words together as a phrase.'],
    ['copp?r ingot*iron', '? matches one character; * matches one or more characters.'],
  ];
</script>

<Window title="Search syntax" {close} {opener}>
  <dl>
    {#each examples as [example, explanation] (example)}
      <div>
        <dt>
          <code
            >{#each parseSearchExpression(example).spans as span, index (index)}<span
                class={span.format ? `fmt-${span.format}` : ''}>{span.text}</span
              >{/each}</code
          >
        </dt>
        <dd>{explanation}</dd>
      </div>
    {/each}
  </dl>
  <p>Without a symbol, the search looks at names, tooltips and identifiers.</p>
  <p>Two colors such as ~red ~pink find blocks that have some of both.</p>
  <p>Colors: {blockColors.join(', ')}.</p>
</Window>

<style>
  dl {
    margin: 0 0 14px;
  }
  dl > div {
    display: grid;
    grid-template-columns: minmax(0, 180px) minmax(0, 1fr);
    align-items: baseline;
    gap: 14px;
    padding: 9px 0;
    border-bottom: 1px solid var(--color-border-subtle);
  }
  dl > div:first-child {
    padding-top: 0;
  }
  dt {
    min-width: 0;
  }
  code {
    font: 14px/1.5 var(--font-mono);
    overflow-wrap: anywhere;
  }
  dd {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-md);
  }
  p {
    margin: 0 0 6px;
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
  }
  @media (max-width: 480px) {
    dl > div {
      grid-template-columns: minmax(0, 1fr);
      gap: 3px;
    }
  }
</style>
