<script lang="ts">
  import type { ItemPlaces } from './itemPlaces.svelte';
  let {
    places,
    label = 'Add to',
    put,
  }: {
    places: ItemPlaces;
    label?: string;
    put: (place: string) => void;
  } = $props();
  const uid = $props.id();
</script>

{#if places.list.length}
  <section aria-labelledby={uid}>
    <h3 id={uid}>{label}</h3>
    <div>
      {#each places.list as { key, name } (key)}
        <button class="mc-button small" onclick={() => put(key)}>{name}</button>
      {/each}
    </div>
  </section>
{/if}

<style>
  section {
    flex: none;
    margin-top: 14px;
  }
  h3 {
    margin: 0 0 6px;
    color: var(--color-text-subtle);
    font-size: var(--text-md);
    font-weight: 400;
  }
  div {
    display: flex;
    gap: 8px;
  }
  button {
    flex: 1;
  }
</style>
