<script lang="ts">
  import SearchField from '../ui/SearchField.svelte';
  let { query, change }: { query: string; change: (query: string) => void } = $props();
</script>

<div class="quest-search">
  <SearchField
    bind:value={() => query, change}
    label="Search all quests"
    placeholder="Search quests"
    clearLabel="Clear quest search"
  />
</div>
