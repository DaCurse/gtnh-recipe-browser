<script lang="ts">
  import NewBlip from '../ui/NewBlip.svelte';
  import { discovered } from './featureDiscovery.svelte';

  let {
    variant = '',
    openNews,
  }: {
    variant?: string;
    /** Pages without the app have no news. */
    openNews?: () => void;
  } = $props();
</script>

<nav class={`project-links ${variant}`} aria-label="Project links">
  <a
    href="https://github.com/DaCurse/gtnh-recipe-browser"
    target="_blank"
    rel="noreferrer"
    aria-label="GTNH Recipe Browser source code on GitHub"
    title="GitHub"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 .8a11.4 11.4 0 0 0-3.6 22.2c.6.1.8-.2.8-.6v-2.2c-3.3.7-4-1.4-4-1.4-.5-1.4-1.3-1.7-1.3-1.7-1.1-.8.1-.8.1-.8 1.2.1 1.8 1.2 1.8 1.2 1.1 1.9 2.8 1.4 3.5 1.1.1-.8.4-1.4.8-1.7-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.6.1-3.2 0 0 1-.3 3.3 1.2a11.2 11.2 0 0 1 6 0c2.3-1.5 3.3-1.2 3.3-1.2.6 1.6.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.4.4.8 1.1.8 2.2v3.3c0 .4.2.7.8.6A11.4 11.4 0 0 0 12 .8Z"
      ></path>
    </svg>
    <span class="name">GitHub</span>
  </a>
  {#if openNews}<button
      aria-haspopup="dialog"
      title={discovered.news ? undefined : 'New since your last visit'}
      onclick={openNews}
      ><svg class="lines" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 3h14v18H5zM8.5 8h7m-7 4h7m-7 4h4" />
      </svg>
      <span
        >What’s new{#if !discovered.news}<NewBlip />{/if}</span
      ></button
    >{/if}
  <a
    href="https://github.com/ShadowTheAge/gtnh/"
    target="_blank"
    rel="noreferrer"
    aria-label="Thanks to ShadowTheAge"
    title="Thanks to ShadowTheAge"
  >
    <img src="./assets/navigation/calculation-processor.png" width="17" height="17" alt="" />
    <span class="name">Thanks to ShadowTheAge</span>
  </a>
</nav>

<style>
  .project-links {
    display: flex;
    align-items: center;
    gap: 16px;
    font-size: var(--text-sm);
  }
  .project-links a,
  button {
    min-height: 44px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--neutral-69);
    text-decoration: none;
    white-space: nowrap;
  }
  button {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    cursor: pointer;
  }
  button span {
    position: relative;
  }
  button span:has(:global(.feature-blip)) {
    padding-right: 10px;
  }
  .project-links a:hover,
  .project-links a:focus-visible,
  button:hover,
  button:focus-visible {
    color: var(--neutral-92);
    text-decoration: underline;
  }
  .project-links svg {
    width: 19px;
    height: 19px;
    flex: 0 0 19px;
    fill: currentColor;
  }
  .project-links .lines {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8px;
  }
  .project-links img {
    width: 17px;
    height: 17px;
    flex: 0 0 17px;
    image-rendering: pixelated;
  }
  .header-links button {
    order: -1;
  }
  .footer-links {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
  }
  .footer-links a:last-child {
    justify-self: end;
  }
  @media (max-width: 600px) {
    .footer-links a {
      min-width: 40px;
    }
    .footer-links a:last-child {
      justify-content: end;
    }
    .footer-links .name {
      display: none;
    }
  }
  /* The header has less room than the footer. */
  @media (max-width: 1390px) {
    .header-links .name {
      display: none;
    }
  }
  @media (max-width: 1020px) {
    .header-links {
      display: none;
    }
  }
</style>
