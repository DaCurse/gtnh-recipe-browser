<script lang="ts">
  import { onMount } from 'svelte';
  import { confirmMove, shouldExplainMove } from '../dataset/renewal';
  import GuideBubble from '../ui/GuideBubble.svelte';
  import type { RecipeView } from '../types';
  import type { RecipeBrowserState } from './recipeBrowserState.svelte';
  /** Shows visitors who knew Machine Usages where its recipes are now. */
  let {
    browserState,
    mode,
    setMode,
    tiered,
  }: {
    browserState: RecipeBrowserState;
    mode: RecipeView;
    setMode: (view: RecipeView) => void;
    /** The machine runs recipes up to a voltage tier. */
    tiered: boolean;
  } = $props();
  let step = $state(0);
  let tabOpened = $state(false);

  const tabs = $derived(browserState.tabs.filter(({ catalyst }) => catalyst));
  const names = $derived(
    new Intl.ListFormat('en').format(['This tab', ...tabs.slice(1).map(({ label }) => label)]),
  );
  const press = matchMedia('(hover: none)').matches ? 'Tap this icon twice' : 'Click this icon';

  onMount(async () => {
    if (await shouldExplainMove()) step = 1;
  });

  // The guide opens the first tab that lists what the machine runs.
  $effect(() => {
    if (step !== 2 || tabOpened || mode !== 'usages' || !browserState.tabsLoaded) return;
    const [tab] = tabs;
    if (!tab) return;
    if (browserState.showingSpecial || browserState.type !== tab.key)
      browserState.selectRecipeType(tab.key);
    tabOpened = true;
  });

  async function close() {
    try {
      await confirmMove();
    } finally {
      step = 0;
    }
  }

  function next() {
    if (step === 3) return void close();
    if (step === 1 && mode !== 'usages') setMode('usages');
    step++;
    // Whoever leaves halfway has seen it too.
    void confirmMove();
  }
</script>

{#if step === 1 && browserState.tabsLoaded}
  <GuideBubble
    guide="machine_usages"
    target=".view-tabs [data-view='usages']"
    title="Machine Usages is gone"
    {step}
    steps={3}
    {next}
    {close}
  >
    Machine recipes now appear in <b>Usages</b>.
  </GuideBubble>
{:else if step === 2 && tabOpened}
  <GuideBubble
    guide="machine_usages"
    target=".machine-tab.active"
    title="Machine recipes"
    {step}
    steps={3}
    {next}
    {close}
  >
    {names}
    {tabs.length > 1 ? 'list' : 'lists'} every recipe this machine can run{tiered
      ? ', up to its voltage tier'
      : ''}.
  </GuideBubble>
{:else if step === 3}
  <GuideBubble
    guide="machine_usages"
    target=".recipe-list .machine-mark.interactive"
    title="Other machines"
    {step}
    steps={3}
    {next}
    {close}
  >
    {press} to see every machine for this kind of recipe, such as other voltage tiers.
  </GuideBubble>
{/if}
