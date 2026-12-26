<script lang="ts">
  import CloseIcon from './CloseIcon.svelte';
  import HighlightedSearchInput from '../search/HighlightedSearchInput.svelte';
  let {
    value = $bindable(),
    input = $bindable(),
    label,
    name,
    placeholder,
    clearLabel = 'Clear search',
    syntax = false,
    correctedWords,
    autofocus = false,
    shortcut,
    onchange,
    onclear,
  }: {
    value: string;
    input?: HTMLInputElement;
    label: string;
    /** Sends the text with the form around the field. */
    name?: string;
    placeholder: string;
    clearLabel?: string;
    /** Color search operators such as @mod while typing. */
    syntax?: boolean;
    correctedWords?: ReadonlySet<string>;
    /** Take focus when the surrounding window opens. */
    autofocus?: boolean;
    /** Keyboard shortcut to show on computers, such as Ctrl K. */
    shortcut?: string;
    onchange?: (value: string) => void;
    onclear?: () => void;
  } = $props();
  function clear() {
    value = '';
    onchange?.('');
    onclear?.();
    input?.focus();
  }
</script>

<div class="search-field">
  <svg viewBox="0 0 16 16" aria-hidden="true"
    ><path d="M7 2.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9ZM10.5 10.5 14 14" /></svg
  >
  {#if syntax}
    <HighlightedSearchInput
      bind:value
      bind:input
      {placeholder}
      {label}
      {correctedWords}
      {autofocus}
    />
  {:else}
    <input
      bind:this={input}
      bind:value
      {name}
      {placeholder}
      aria-label={label}
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      data-autofocus={autofocus || undefined}
      oninput={(event) => onchange?.(event.currentTarget.value)}
    />
  {/if}
  {#if value}<button type="button" aria-label={clearLabel} onclick={clear}><CloseIcon /></button
    >{:else if shortcut}<kbd>{shortcut}</kbd>{/if}
</div>

<style>
  .search-field {
    display: flex;
    align-items: center;
    width: 100%;
    min-width: 0;
    height: 44px;
    padding-left: 10px;
    border: 2px solid var(--color-bevel-light);
    background: var(--color-field);
  }
  .search-field:focus-within {
    border-color: var(--color-focus);
  }
  svg {
    width: 16px;
    height: 16px;
    flex: none;
    margin-right: 10px;
    fill: none;
    stroke: var(--color-text-subtle);
    stroke-width: 2;
    stroke-linecap: square;
  }
  input {
    flex: 1;
    align-self: stretch;
    width: 100%;
    min-width: 0;
    padding: 0;
    border: 0;
    outline: 0;
    background: none;
    color: var(--color-text);
    font: 400 var(--text-base) / 40px var(--font-sans);
  }
  input::placeholder {
    color: var(--color-text-placeholder);
  }
  kbd {
    margin-right: 10px;
    padding: 2px 6px;
    border: 1px solid var(--color-border-subtle);
    color: var(--color-text-placeholder);
    font-size: var(--text-sm);
    white-space: nowrap;
  }
  @media (max-width: 800px), (pointer: coarse) {
    kbd {
      display: none;
    }
  }
  button {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    flex: none;
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-text-subtle);
    cursor: pointer;
  }
  button:hover {
    color: var(--color-text);
  }
  button:focus-visible {
    outline-offset: -4px;
  }
</style>
