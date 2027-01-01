<script lang="ts">
  import ProjectLinks from './ProjectLinks.svelte';

  let { landing = false, openNews }: { landing?: boolean; openNews: () => void } = $props();
</script>

<footer class:landing>
  <ProjectLinks variant="footer-links" {openNews} />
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
    display: block;
    margin-top: auto;
    padding: 0 16px;
  }
  @media (max-width: 1020px) {
    footer {
      display: block;
    }
  }
</style>
