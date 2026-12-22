<script lang="ts">
  import type { Snippet } from 'svelte';
  import FeedbackButton from '../feedback/FeedbackButton.svelte';
  import NewBlip from '../ui/NewBlip.svelte';
  import ProjectLinks from './ProjectLinks.svelte';
  import type { DatasetState } from '../types';

  let {
    navigation,
    datasetVersion,
    activeDataset,
    datasetUpdateAvailable,
    newVersion,
    shellUpdating,
    landing = false,
    showProjectLinks = true,
    showHome,
    openDatasetManager,
    openFeedback,
  }: {
    navigation?: Snippet;
    datasetVersion: string;
    activeDataset?: DatasetState;
    datasetUpdateAvailable: boolean;
    /** A GTNH version released since the version window was last opened. */
    newVersion?: string;
    shellUpdating: boolean;
    landing?: boolean;
    showProjectLinks?: boolean;
    showHome: () => void;
    openDatasetManager: () => void;
    openFeedback?: () => void;
  } = $props();

  const news = $derived(newVersion ? `${newVersion} is new` : '');
  const status = $derived(
    datasetUpdateAvailable
      ? 'Update available'
      : activeDataset?.status === 'complete'
        ? 'Available offline'
        : activeDataset
          ? 'Partly saved for offline use'
          : 'Online only',
  );
</script>

<header class:landing>
  <a
    class="brand"
    href="./"
    title="Home"
    aria-label="GTNH Recipe Browser home"
    onclick={(event) => {
      event.preventDefault();
      showHome();
    }}
  >
    <span class="brand-cube"
      ><img src="./assets/gtnh-logo-header.webp" width="84" height="84" alt="" /></span
    >
    <span class="brand-title"><b>GTNH</b> <small>Recipe Browser</small></span>
  </a>
  {#if navigation}{@render navigation()}{/if}
  <div class="header-utilities">
    {#if showProjectLinks}
      <ProjectLinks variant="header-links" />
    {/if}
    <FeedbackButton {openFeedback} />
    <button
      class="mc-button version"
      aria-label={[`GTNH ${datasetVersion}. Change version`, news].filter(Boolean).join('. ')}
      title={[`GTNH ${datasetVersion}`, status, news].filter(Boolean).join(' · ')}
      onclick={openDatasetManager}
    >
      <span class="version-title">
        <span class="version-number">{datasetVersion}</span>
      </span>
      {#if datasetUpdateAvailable || newVersion}<NewBlip />{/if}
      <svg class="chevron-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="m7 9 5 5 5-5"></path>
      </svg>
    </button>
  </div>
</header>

{#if shellUpdating}
  <div class="update-banner window-frame" role="status">Updating the app…</div>
{/if}

<style>
  header {
    height: 60px;
    flex: none;
    display: flex;
    gap: 12px;
    align-items: center;
    padding: 0 16px;
    border-bottom: 1px solid var(--color-border-subtle);
    background: var(--neutral-21);
    z-index: 5;
  }
  .brand {
    width: max-content;
    display: flex;
    gap: 11px;
    align-items: center;
    text-decoration: none;
    color: white;
  }
  .brand-cube {
    display: grid;
    place-items: center;
    width: 42px;
    height: 42px;
    flex: 0 0 42px;
  }
  .brand-cube img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
    filter: drop-shadow(0 2px 4px var(--black-a60));
  }
  .brand span:last-child {
    display: flex;
    flex-direction: column;
    line-height: 1;
  }
  .brand b {
    font: 18px/24px Minecraft;
    letter-spacing: 0;
    color: var(--color-text);
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  .brand small {
    margin-top: 3px;
    color: var(--neutral-61);
    font: 15px/18px Minecraft;
    letter-spacing: 0;
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  .version {
    flex: none;
    width: 118px;
    min-width: 0;
    min-height: 40px;
    padding: 4px 26px 4px 8px;
    position: relative;
  }
  .version .version-title {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--text-md);
    font-weight: 700;
  }
  .version-number {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .chevron-icon {
    position: absolute;
    right: 10px;
    top: 52%;
    width: 20px;
    height: 20px;
    transform: translateY(-50%);
    fill: none;
    stroke: var(--neutral-71);
    stroke-width: 2;
    stroke-linecap: square;
  }
  .update-banner {
    position: fixed;
    z-index: 30;
    inset: 12px 12px auto;
    width: fit-content;
    margin-inline: auto;
    padding: 12px 18px;
    font: 400 14px/20px var(--font-pixel);
    text-shadow: 1px 1px var(--mc-text-shadow);
    pointer-events: none;
  }
  .header-utilities {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 16px;
    flex: none;
  }
  @media (max-width: 1200px) {
    :global(.header-utilities .header-links) {
      display: none;
    }
  }
  @media (max-width: 400px) {
    header:not(.landing) {
      column-gap: 3px;
      padding-inline: 4px;
    }
    header:not(.landing) .version {
      width: 72px;
    }
  }
  @media (max-width: 800px) {
    header {
      padding: 0 8px;
      gap: 6px;
      height: 54px;
      position: sticky;
      top: 0;
    }
    header.landing {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
    }
    .landing .brand {
      justify-self: start;
    }
    .landing .header-utilities {
      grid-column: 2;
      margin-left: 0;
    }
    .header-utilities {
      gap: 0;
    }
    .landing .header-utilities :global([data-feedback-button]) {
      position: absolute;
      right: 8px;
      top: 50%;
      transform: translateY(-50%);
    }
    :global(header .primary-nav) {
      flex: 1;
      justify-content: center;
    }
    .brand {
      flex: none;
    }
    .brand span.brand-title {
      display: none;
    }
    .brand-cube {
      width: 32px;
      height: 32px;
      flex-basis: 32px;
    }
    .version {
      width: 78px;
    }
    .landing .version {
      width: 94px;
    }
    .chevron-icon {
      width: 14px;
      height: 14px;
      right: 4px;
    }
  }
</style>
