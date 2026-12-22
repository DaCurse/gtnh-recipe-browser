<script lang="ts">
  import FeatureLink from './FeatureLink.svelte';
  import { discovered } from './featureDiscovery.svelte';
  import type { Screen } from './navigation';
  let {
    itemsHref,
    finderHref,
    questsHref,
    screen,
    openItems,
    openFinder,
    openQuests,
  }: {
    itemsHref: string;
    finderHref: string;
    questsHref: string;
    screen: Screen;
    openItems: () => void;
    openFinder: () => void;
    openQuests: () => void;
  } = $props();
</script>

<nav class="primary-nav" aria-label="Main navigation">
  <FeatureLink
    label="Items"
    icon={`${import.meta.env.BASE_URL}assets/navigation/items.png`}
    href={itemsHref}
    active={screen === 'item' || screen === 'catalog'}
    onclick={openItems}
  />
  <FeatureLink
    label="Recipe Finder"
    shortLabel="Finder"
    icon={`${import.meta.env.BASE_URL}assets/navigation/finder.png`}
    href={finderHref}
    active={screen === 'finder'}
    undiscovered={!discovered.finder}
    onclick={openFinder}
  />
  <FeatureLink
    label="Questbook Browser"
    shortLabel="Quests"
    icon={`${import.meta.env.BASE_URL}assets/navigation/quests.png`}
    href={questsHref}
    active={screen === 'quests'}
    undiscovered={!discovered.quests}
    onclick={openQuests}
  />
</nav>

<style>
  .primary-nav {
    display: flex;
    flex: none;
    align-items: center;
    gap: 5px;
    min-width: 0;
    font-family: var(--font-sans);
    font-weight: 600;
  }
  @media (max-width: 800px) {
    .primary-nav {
      flex: 1;
      justify-content: center;
    }
  }
  @media (max-width: 600px) {
    .primary-nav {
      gap: 3px;
    }
  }
</style>
