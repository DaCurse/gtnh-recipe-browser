<script lang="ts" generics="Choice extends DownloadChoice">
  import type { DownloadChoice } from './downloadChoice';
  import Window from '../ui/Window.svelte';
  import ItemIcon from '../items/ItemIcon.svelte';
  import type { CatalogEntry } from '../types';
  let {
    title,
    entry,
    version,
    filter,
    choices,
    unit,
    close,
    download,
  }: {
    title: string;
    entry: CatalogEntry;
    version: string;
    /** The active filter, shown with the choice that uses it. */
    filter: string;
    choices: Choice[];
    /** What the counts count, for one and for many. */
    unit: [one: string, many: string];
    close: () => void;
    download: (choice: Choice) => void;
  } = $props();
  let picked = $state(0);
</script>

<Window name="export-dialog" {title} width={480} {close}>
  {#snippet icon()}<span class="icon"><ItemIcon {entry} size={40} frame={false} /></span>{/snippet}
  <form
    onsubmit={(event) => {
      event.preventDefault();
      download(choices[picked]!);
    }}
  >
    <fieldset>
      <legend>What to include</legend>
      {#each choices as choice, index (choice.name)}
        <label class="export-choice">
          <input type="radio" name="download-choice" value={index} bind:group={picked} />
          <span class="mark" aria-hidden="true"></span>
          <span class="text"
            ><b>{choice.name}</b><small
              >{#if choice.filtered}Filtered by <span class="symbol">{filter}</span
                >{:else}{choice.note}{/if}</small
            ></span
          >
          {#if choice.count !== undefined}<data value={choice.count}
              >{choice.count.toLocaleString()} {unit[choice.count === 1 ? 0 : 1]}</data
            >{/if}
        </label>
      {/each}
    </fieldset>
    <footer>
      <small>GTNH {version}</small>
      <button class="mc-button" type="submit">Download JSON</button>
    </footer>
  </form>
</Window>

<style>
  .icon {
    display: flex;
    flex: none;
  }
  fieldset {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    margin-bottom: 8px;
    padding: 0;
    font-size: var(--text-md);
  }
  .export-choice {
    position: relative;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 60px;
    padding: 8px 14px 8px 12px;
    border: 2px solid var(--color-bevel-light);
    cursor: pointer;
  }
  .export-choice + .export-choice {
    margin-top: 6px;
  }
  .export-choice:hover,
  .export-choice:has(:checked) {
    background: var(--color-surface-raised);
  }
  .export-choice:has(:checked) {
    border-color: var(--color-selected);
  }
  .export-choice:has(:focus-visible) {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }
  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .mark {
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    flex: none;
    border: 2px solid var(--color-bevel-light);
    background: var(--color-field);
  }
  input:checked + .mark::after {
    content: '';
    width: 8px;
    height: 8px;
    background: var(--color-selected);
  }
  .text {
    flex: 1;
    min-width: 0;
  }
  b {
    display: block;
    font: 400 16px/22px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  small {
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
  }
  .text small {
    display: block;
    overflow-wrap: anywhere;
  }
  data {
    flex: none;
    color: var(--color-text-muted);
    font-size: var(--text-md);
    font-variant-numeric: tabular-nums;
  }
  footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-top: 16px;
  }
</style>
