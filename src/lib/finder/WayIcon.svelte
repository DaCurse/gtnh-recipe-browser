<script lang="ts">
  import ItemIcon from '../items/ItemIcon.svelte';
  import type { CatalogEntry } from '../types';
  /** What a way goes by, with the machine that it needs small in the corner. */
  let { entry, machine }: { entry?: CatalogEntry; machine?: CatalogEntry } = $props();
</script>

{#if entry && machine}
  <div class="pair">
    <ItemIcon {entry} size={32} />
    <div class="machine"><ItemIcon entry={machine} size={20} frame={false} unpadded /></div>
  </div>
{:else if entry ?? machine}
  <ItemIcon entry={(entry ?? machine)!} size={32} />
{/if}

<style>
  .pair {
    position: relative;
    flex: none;
    margin-right: 4px;
  }
  .machine {
    position: absolute;
    right: -5px;
    bottom: -1px;
    /* Keeps it apart from what it covers. */
    filter: drop-shadow(0 0 1px var(--black-a80)) drop-shadow(0 0 1px var(--black-a80));
  }
</style>
