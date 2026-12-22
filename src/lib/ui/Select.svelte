<script lang="ts" generics="Value extends string | number">
  let {
    value = $bindable(),
    options,
    label,
    disabled = false,
    onchange,
  }: {
    value: Value;
    options: readonly { value: Value; label: string; description?: string }[];
    label: string;
    disabled?: boolean;
    onchange?: (value: Value) => void;
  } = $props();
</script>

<span class="mc-button-surface small select" class:disabled>
  <select aria-label={label} {disabled} bind:value onchange={() => onchange?.(value)}>
    {#each options as option (option.value)}<option value={option.value} title={option.description}
        >{option.label}</option
      >{/each}
  </select>
  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
</span>

<style>
  .select {
    position: relative;
  }
  select {
    width: 100%;
    min-width: 0;
    min-height: 32px;
    padding: 0 26px 0 8px;
    appearance: none;
    border: 0;
    outline: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-shadow: inherit;
    text-overflow: ellipsis;
    cursor: pointer;
  }
  option {
    background: var(--color-surface);
    color: var(--color-text);
    font-family: var(--font-sans);
    text-shadow: none;
  }
  select:disabled {
    cursor: default;
    opacity: 0.6;
  }
  .select:has(:focus-visible) {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }
  svg {
    position: absolute;
    top: 50%;
    right: 6px;
    width: 16px;
    height: 16px;
    transform: translateY(-50%);
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: square;
    pointer-events: none;
  }
</style>
