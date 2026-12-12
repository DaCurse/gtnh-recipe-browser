<script lang="ts">
  import { formatNbt } from './nbt';
  let { source }: { source: string } = $props();
  const formatted = $derived.by(() => {
    try {
      return formatNbt(source);
    } catch {
      return source;
    }
  });
</script>

<pre class="nbt-tree" aria-label="Item NBT">{formatted}</pre>

<style>
  .nbt-tree {
    margin: 8px 0 0;
    padding: 8px 0 0;
    border-top: 1px solid var(--purple-43);
    color: var(--mauve-75);
    font: 12px/1.5 var(--font-mono);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    text-shadow: none;
  }
</style>
