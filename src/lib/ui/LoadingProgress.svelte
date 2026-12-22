<script lang="ts">
  import ProgressBar from './ProgressBar.svelte';
  let {
    title,
    detail,
    progress,
    label = title,
  }: {
    title: string;
    detail?: string;
    progress?: number;
    label?: string;
  } = $props();
</script>

<div class="loading-progress" role="status" aria-live="polite">
  <p class="title">{title}</p>
  {#if detail}<p class="stage">{detail}</p>{/if}
  <ProgressBar {label} value={progress} />
</div>

<style>
  .loading-progress {
    grid-column: 1 / -1;
    width: min(352px, 100%);
    margin: auto;
    padding: 40px 16px;
    text-align: center;
  }
  .title {
    margin: 0 0 14px;
    color: var(--color-text);
    font: 400 18px/24px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  .stage {
    margin: -8px 0 14px;
    color: var(--color-text-subtle);
    font: 400 var(--text-sm) / 18px var(--font-sans);
  }
</style>
