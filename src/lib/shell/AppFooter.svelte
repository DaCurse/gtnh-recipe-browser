<script lang="ts">
  import ProjectLinks from './ProjectLinks.svelte';

  let { landing = false }: { landing?: boolean } = $props();
  const buildRevision = __SHELL_REVISION__;
  const buildDate = __BUILD_DATE__;
</script>

<footer class:landing>
  <ProjectLinks />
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
    border-top: 1px solid #41434b;
    background: #25262d;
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
    color: #989da2;
    font-size: 12px;
    line-height: 1.5;
    text-align: center;
  }
  time {
    font-family: var(--font-mono);
  }
  @media (max-width: 800px) {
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
