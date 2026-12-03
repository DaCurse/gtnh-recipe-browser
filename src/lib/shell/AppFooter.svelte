<script lang="ts">
  import ProjectLinks from './ProjectLinks.svelte';

  let { landing = false }: { landing?: boolean } = $props();
</script>

<footer class:landing>
  <ProjectLinks />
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
    display: block;
    margin-top: auto;
    padding: 0 16px;
  }
  footer :global(.project-links) {
    justify-content: space-between;
  }
  @media (max-width: 800px) {
    footer {
      display: block;
    }
  }
</style>
