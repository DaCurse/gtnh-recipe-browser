<script lang="ts">
  import GuideBubble from '../ui/GuideBubble.svelte';
  import type { MultiblockGuideState } from './guide.svelte';
  let { guide }: { guide: MultiblockGuideState } = $props();
  const touch = matchMedia('(hover: none)').matches;
  const { name, next, finish } = $derived(guide);
  const step = $derived(guide.step);
</script>

{#if step === 1}
  <GuideBubble
    guide={name}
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
    guide={name}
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
    guide={name}
    target=".multiblock .controls"
    title="Works like in NEI"
    {step}
    steps={4}
    {next}
    close={finish}
  >
    Drag to turn, {touch ? 'pinch' : 'scroll'} to zoom. <b>H</b> shows where hatches go.
  </GuideBubble>
{:else if step === 4}
  <GuideBubble
    guide={name}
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
