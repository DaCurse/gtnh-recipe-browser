<script lang="ts">
  import { blockColors } from './blockColors';
  import { onMount } from 'svelte';
  import { parseSearchExpression } from './searchSyntax';
  let { close, opener }: { close: () => void; opener?: HTMLElement } = $props();
  let dialog: HTMLDialogElement;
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
  onMount(() => {
    dialog.showModal();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  });
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="search-guide-title"
  oncancel={(event) => {
    event.preventDefault();
    close();
  }}
  onclick={(event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      close();
  }}
>
  <header>
    <h2 id="search-guide-title">Search syntax</h2>
    <button class="close" aria-label="Close search syntax" onclick={close}>×</button>
  </header>
  <p>
    Combine these modifiers in the item catalogue and Recipe Finder item pickers. Searches ignore
    case.
  </p>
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
  <p class="note">Combine colors like ~red ~pink to require both at a lower cutoff.</p>
  <p class="note">Block colors: {blockColors.join(', ')}.</p>
  <p class="note">Without a prefix, search names, tooltips and identifiers.</p>
</dialog>

<style>
  dialog {
    width: min(560px, calc(100vw - 28px));
    max-height: calc(100dvh - 28px);
    overflow: auto;
    padding: 20px;
    border: 1px solid var(--neutral-51);
    border-radius: var(--radius-lg);
    color: var(--neutral-92);
    background: var(--color-surface);
  }
  dialog::backdrop {
    background: var(--neutral-12-a80);
    backdrop-filter: blur(4px);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  h2 {
    margin: 0;
    font-size: 19px;
  }
  .close {
    width: 36px;
    height: 36px;
    border: 0;
    background: none;
    color: var(--neutral-80);
    font-size: 26px;
    cursor: pointer;
  }
  p {
    color: var(--neutral-78);
    font-size: var(--text-md);
    line-height: 1.6;
  }
  dl {
    margin: 14px 0;
  }
  dl > div {
    display: grid;
    grid-template-columns: minmax(0, 180px) minmax(0, 1fr);
    align-items: baseline;
    gap: 14px;
    padding: 9px 0;
    border-bottom: 1px solid var(--neutral-37);
  }
  dl > div:last-child {
    border-bottom: 0;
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
    color: var(--neutral-78);
    font-size: var(--text-md);
    line-height: 1.5;
  }
  .note {
    margin-bottom: 0;
    font-size: var(--text-sm);
    color: var(--neutral-69);
  }
  @media (max-width: 480px) {
    dialog {
      padding: 16px;
    }
    dl > div {
      grid-template-columns: minmax(0, 1fr);
      gap: 3px;
      padding: 8px 0;
    }
  }
</style>
