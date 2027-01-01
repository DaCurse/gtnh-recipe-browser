<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { markGuide, trackEvent } from '../analytics';
  import GuideBubble from '../ui/GuideBubble.svelte';
  import { GUIDE_EXAMPLE } from './chainExamples';
  import type { RecipeConstraints } from './recipeFinder';
  /** Shows what recipe chain does, with an example. */
  let {
    constraints,
    change,
    mode,
    setMode,
    close,
  }: {
    constraints: RecipeConstraints;
    change: (next: RecipeConstraints) => void;
    mode: 'recipes' | 'chain';
    setMode: (mode: 'recipes' | 'chain') => void;
    close: () => void;
  } = $props();
  const GUIDE = 'finder';
  const STEPS = 4;
  const touch = matchMedia('(hover: none)').matches;
  const example: RecipeConstraints = { inputs: [], outputs: [GUIDE_EXAMPLE] };
  const key = ({ inputs, outputs, through }: RecipeConstraints) =>
    JSON.stringify([inputs, outputs, through]);
  let step = $state(1);
  let finished = false;
  /** What the person had open. The example gives it back. */
  const before = untrack(() => ({ constraints, mode }));

  // The example's own search isn't what someone looked for.
  $effect(() => markGuide(GUIDE));
  $effect(() => {
    const isExample = mode === 'chain' && key(constraints) === key(example);
    const chosen = mode === 'chain' && before.mode !== 'chain';
    untrack(() => {
      if (step === 1) {
        // The bubble points at the button, so people also click that.
        if (chosen) showExample();
      } else if (!isExample) {
        // The person goes on without the guide.
        leave();
        close();
      }
    });
  });
  onDestroy(() => {
    leave();
    close();
  });

  function showExample() {
    step = 2;
    if (mode !== 'chain') setMode('chain');
    change(example);
  }
  function leave() {
    if (finished) return;
    finished = true;
    trackEvent('guide_finished', { guide: GUIDE, step, completed: step === STEPS });
  }
  /** The bubble reports this end itself. */
  function finish() {
    finished = true;
    const { inputs, outputs } = before.constraints;
    if (step > 1 && inputs.length + outputs.length) {
      if (before.mode !== mode) setMode(before.mode);
      change(before.constraints);
    }
    close();
  }
  function next() {
    if (step === 1) showExample();
    else if (step === STEPS) finish();
    else step++;
  }
</script>

{#snippet bubble(target: string, title: string, text: string)}
  {#key step}
    <GuideBubble guide={GUIDE} {target} {title} {step} steps={STEPS} {next} close={finish}>
      {text}
    </GuideBubble>
  {/key}
{/snippet}

{#if step === 1}
  {@render bubble(
    '.finder-modes button:last-child',
    'The finder got revamped',
    'Recipe chain finds more relevant routes now.',
  )}
{:else if step === 2}
  {@render bubble(
    '.constraint-side[data-side="inputs"]',
    'Inputs are optional',
    'Leave this empty to see what you can start from.',
  )}
{:else if step === 3}
  {@render bubble(
    '.chain-sources .choices',
    'Compare routes',
    'Each button is a different route. The first is usually the best.',
  )}
{:else}
  {@render bubble(
    '.constraint-side[data-side="through"]',
    'Go through an item',
    touch
      ? 'Hold any item in the steps and tap Through to only see routes that use it.'
      : 'Drag any item from the steps into this box to only see routes that use it.',
  )}
{/if}
