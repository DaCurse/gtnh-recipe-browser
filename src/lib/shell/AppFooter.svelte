<script lang="ts">
  import ProjectLinks from './ProjectLinks.svelte';

  let { landing = false, openNews }: { landing?: boolean; openNews: () => void } = $props();
  const buildRevision = __SHELL_REVISION__;
  const buildDate = __BUILD_DATE__;
</script>

<footer class:landing>
  <ProjectLinks variant={landing ? 'landing-links' : 'footer-links'} {openNews} />
  {#if landing}
    <small class="build-revision">
      App build <code>{buildRevision}</code> · Built
      <time datetime={buildDate}>{buildDate}</time>
    </small>
  {/if}
</footer>

<style>
  footer {
    display: none;
    flex: none;
    padding: 0 14px;
    border-top: 1px solid var(--neutral-38);
    background: var(--neutral-27);
  }
  .landing {
    display: grid;
    margin-top: auto;
    padding: 0 16px;
  }
  footer :global(.project-links) {
    justify-content: space-between;
  }
  .landing :global(.project-links),
  .build-revision {
    grid-area: 1 / 1;
  }
  .build-revision {
    place-self: center;
    color: var(--neutral-69);
    font-size: var(--text-sm);
    line-height: 1.5;
    text-align: center;
  }
  time {
    font-family: var(--font-mono);
  }
  @media (max-width: 980px) {
    footer:not(.landing) {
      display: block;
    }
  }
  @media (max-width: 600px) {
    .build-revision {
      grid-area: 2 / 1;
      margin-bottom: 8px;
    }
  }
</style>
