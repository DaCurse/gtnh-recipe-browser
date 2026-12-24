<script lang="ts">
  import { formatBytes } from '../ui/formatBytes';
  import type { RenewalNotice } from './datasetManagerState.svelte';
  let { notice, close }: { notice: RenewalNotice; close: () => void } = $props();
  const names = $derived(new Intl.ListFormat('en').format(notice.versions));
  const several = $derived(notice.versions.length > 1);
  const title = $derived(notice.sameFormat ? 'Updated downloads' : 'Smaller downloads');
</script>

<aside class="notice window-frame" aria-label={title}>
  <div role="status">
    <h2>{title}</h2>
    <p>
      {#if notice.sameFormat}
        Your {names}
        {several ? 'downloads are' : 'download is'} being replaced with newer data. This downloads
        <b>{formatBytes(notice.newBytes)}</b>.
      {:else}
        Versions on this site now share most of their data, so they load less and take up less
        space.
        {#if notice.versions.length}
          Your {names}
          {several ? 'downloads are' : 'download is'} being replaced and will take
          <b>{formatBytes(notice.newBytes)}</b> instead of <b>{formatBytes(notice.storedBytes)}</b>.
        {:else}
          The old data saved on this device has been cleared.
        {/if}
      {/if}
    </p>
  </div>
  <button class="mc-button" onclick={close}>{notice.sameFormat ? 'Got it' : 'Cool!'}</button>
</aside>

<style>
  .notice {
    position: fixed;
    z-index: 41;
    right: max(12px, env(safe-area-inset-right));
    bottom: max(12px, env(safe-area-inset-bottom));
    width: min(340px, calc(100% - 24px));
    padding: 12px;
  }
  h2 {
    margin: 0;
    font: 400 14px/20px var(--font-pixel);
    text-shadow: 1px 1px var(--mc-text-shadow);
  }
  p {
    margin: 6px 0 12px;
    font-size: var(--text-base);
    line-height: 1.5;
  }
  b {
    font-weight: 600;
  }
  button {
    width: 100%;
  }
</style>
