<script lang="ts">
  import Pager from '../ui/Pager.svelte';
  let {
    page = $bindable(),
    count,
    label,
    noun,
  }: { page: number; count: number; label: string; noun: string } = $props();
</script>

{#if count > 1}
  <Pager {page} pages={count} {label} {noun} change={(next) => (page = next)} />
{/if}
