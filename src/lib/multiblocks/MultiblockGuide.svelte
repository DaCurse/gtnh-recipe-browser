<script lang="ts">
  import { discover } from '../shell/featureDiscovery.svelte';
  import GuideBubble from '../ui/GuideBubble.svelte';
  /** Tells once that NEI's tab is here, and opens it. */
  let {
    listed,
    opened,
    showMultiblocks,
    open,
    finish,
  }: {
    /** The item list shows only multiblocks. */
    listed: boolean;
    /** A multiblock is open in 3D. */
    opened: boolean;
    showMultiblocks: () => void;
    open: () => void;
    finish: () => void;
  } = $props();
  let step = $state(1);
  const touch = matchMedia('(hover: none)').matches;

  // They can also choose the filter and a multiblock themselves.
  $effect(() => {
    if (step === 1 && listed) step = 2;
    if (step === 2 && opened) step = 3;
  });

  function next() {
    // Whoever leaves halfway has seen it too.
    discover('multiblocks');
    if (step === 1) showMultiblocks();
    else if (step === 2) open();
    else if (step === 3) step = 4;
    else finish();
  }
</script>

{#if step === 1}
  <GuideBubble
    guide="multiblocks"
    target=".catalog-sidebar .result-bar .select"
    title="Multiblock Structures are here"
    {step}
    steps={4}
    {next}
    close={finish}
  >
    Use this dropdown to filter by type, such as <b>Multiblocks</b>.
  </GuideBubble>
{:else if step === 2}
  <GuideBubble
    guide="multiblocks"
    target=".catalog-sidebar [data-guide]"
    title="Pick a multiblock"
    {step}
    steps={4}
    {next}
    close={finish}
  >
    Its <b>Multiblock Structure</b> tab has the 3D view.
  </GuideBubble>
{:else if step === 3}
  <GuideBubble
    guide="multiblocks"
    target=".multiblock .controls"
    title="Works like in NEI"
    {step}
    steps={4}
    {next}
    close={finish}
  >
    Drag to turn, {touch ? 'pinch' : 'scroll'} to zoom. <b>H</b> shows where hatches go.
  </GuideBubble>
{:else}
  <GuideBubble
    guide="multiblocks"
    target=".multiblock .scene"
    title={touch ? 'Tap a block' : 'Click a block'}
    {step}
    steps={4}
    {next}
    close={finish}
  >
    The blocks that fit there appear on the right.
  </GuideBubble>
{/if}
