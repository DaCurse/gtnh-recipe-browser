<script lang="ts">
  import ItemIcon from '../items/ItemIcon.svelte';
  import type { CatalogEntry } from '../types';
  /** What a way goes by, with the machine that it needs small in the corner. */
  let {
    entry,
    machine,
    frame = true,
  }: { entry?: CatalogEntry; machine?: CatalogEntry; frame?: boolean } = $props();
</script>

{#if entry && machine}
  <div class="pair" class:frame>
    <ItemIcon {entry} size={32} {frame} />
    <div class="machine"><ItemIcon entry={machine} size={20} frame={false} unpadded /></div>
  </div>
{:else if entry ?? machine}
  <ItemIcon entry={(entry ?? machine)!} size={32} {frame} />
{/if}

<style>
  .pair {
    position: relative;
    flex: none;
  }
  .frame {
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
