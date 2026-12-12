<script lang="ts">
  let { query, change }: { query: string; change: (query: string) => void } = $props();
</script>

<label class="quest-search"
  ><span class="sr-only">Search all quests</span>
  <input
    aria-label="Search all quests"
    placeholder="Search all quests…"
    value={query}
    oninput={(event) => change(event.currentTarget.value)}
  />
  {#if query}<button aria-label="Clear quest search" onclick={() => change('')}>×</button>{/if}
</label>

<style>
  .quest-search {
    display: flex;
    gap: 6px;
    padding: 10px;
    background: var(--color-surface-deep);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    min-height: 42px;
  }
  .quest-search:focus-within {
    border-color: var(--neutral-66);
  }
  input {
    width: 100%;
    min-width: 0;
    background: none;
    border: 0;
    outline: none;
    color: var(--neutral-92);
    font-size: var(--text-md);
  }
  button {
    background: none;
    border: 0;
    cursor: pointer;
    color: var(--color-text-subtle);
    padding: 0 6px;
  }
</style>
