<script lang="ts">
  import type { Snippet } from 'svelte';
  let {
    checked = $bindable(),
    onchange,
    children,
  }: { checked: boolean; onchange?: (checked: boolean) => void; children: Snippet } = $props();
</script>

<label>
  <input type="checkbox" bind:checked onchange={() => onchange?.(checked)} />
  <span class="box" aria-hidden="true"
    ><svg viewBox="0 0 16 16"><path d="m3 8 3 4 7-8" /></svg></span
  >
  <span>{@render children()}</span>
</label>

<style>
  label {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 10px;
    min-height: 40px;
    cursor: pointer;
  }
  input {
    position: absolute;
    width: 24px;
    height: 24px;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .box {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    flex: none;
    border: 2px solid var(--color-bevel-light);
    background: var(--color-field);
    pointer-events: none;
  }
  svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: var(--color-selected);
    stroke-width: 3;
    stroke-linecap: square;
    visibility: hidden;
  }
  input:checked + .box svg {
    visibility: visible;
  }
  input:focus-visible + .box {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }
</style>
