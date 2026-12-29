<script lang="ts">
  import { trackEvent } from '../analytics';
  import ItemIcon from '../items/ItemIcon.svelte';
  import type { CatalogEntry } from '../types';
  import type { RecipeConstraints } from './recipeFinder';
  /** Something to click for who doesn't know what to ask a recipe chain. */
  let {
    entries,
    open,
  }: {
    entries: ReadonlyMap<string, CatalogEntry>;
    open: (constraints: RecipeConstraints) => void;
  } = $props();
  /** One for early on, one that surprises, and one that leaves open what it comes from. */
  const EXAMPLES: Array<{ input?: string; output: string }> = [
    { input: 'i:minecraft:dirt:0', output: 'i:gregtech:gt.metaitem.01:2019' },
    { input: 'i:minecraft:potato:0', output: 'f:gregtech:molten.epoxid' },
    { output: 'i:gregtech:gt.metaitem.01:2070' },
  ];
  /** Not every version has all of them. */
  const examples = $derived(
    EXAMPLES.flatMap(({ input, output }) => {
      const from = input ? entries.get(input) : undefined;
      const to = entries.get(output);
      return to && (from || !input) ? [{ from, to }] : [];
    }),
  );
</script>

{#if examples.length}
  <div class="examples">
    {#each examples as { from, to } (to.id)}
      <button
        class="mc-button small"
        aria-label={from ? `${from.name} to ${to.name}` : undefined}
        onclick={() => {
          trackEvent('chain_example_opened', {
            input_name: from?.name ?? '',
            output_name: to.name,
          });
          open({ inputs: from ? [from.id] : [], outputs: [to.id] });
        }}
      >
        {#if from}
          <ItemIcon entry={from} size={32} />
          <span>{from.name}</span>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h11M9 4l4 4-4 4" /></svg>
          <ItemIcon entry={to} size={32} />
          <span>{to.name}</span>
        {:else}
          <ItemIcon entry={to} size={32} />
          <span>How to make {to.name}</span>
        {/if}
      </button>
    {/each}
  </div>
{/if}

<style>
  .examples {
    display: grid;
    justify-items: center;
    gap: 4px;
  }
  button {
    max-width: 100%;
  }
  span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  svg {
    flex: none;
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: square;
  }
</style>
