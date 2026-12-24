<script lang="ts">
  import EmptyState from '../ui/EmptyState.svelte';
  let { error, retry }: { error: string; retry?: () => void } = $props();
  const canUnpack = typeof WebAssembly !== 'undefined';
</script>

<EmptyState
  error
  title="Items didn’t load"
  text={canUnpack
    ? 'Check your connection and try again.'
    : 'WebAssembly is turned off in this browser. Turn it on to load items.'}
  details={error}
  retry={canUnpack ? retry : undefined}
/>
