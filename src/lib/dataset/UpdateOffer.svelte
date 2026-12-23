<script lang="ts">
  import { formatBytes } from '../ui/formatBytes';
  import Window from '../ui/Window.svelte';
  import type { UpdateOffer } from './datasetManagerState.svelte';
  let {
    offer,
    update,
    keep,
  }: {
    offer: UpdateOffer;
    update: () => void;
    keep: () => void;
  } = $props();
  const names = $derived(
    new Intl.ListFormat('en').format(offer.versions.map((version) => version.gtnhVersion)),
  );
  const several = $derived(offer.versions.length > 1);
</script>

<Window name="update-offer" title="Smaller downloads" width={440} close={keep}>
  <p>GTNH versions now share most of their data, so downloads take less space.</p>
  <p>
    Your {names}
    {several ? 'downloads use' : 'download uses'}
    <b>{formatBytes(offer.storedBytes)}</b>. Updating replaces {several ? 'them' : 'it'} and brings that
    down to
    <b>{formatBytes(offer.updatedBytes)}</b>.
  </p>
  <p class="later">You can also update later under Versions.</p>
  <footer>
    <button class="mc-button" onclick={keep}>Keep old</button>
    <button class="mc-button primary" onclick={update}>Update</button>
  </footer>
</Window>

<style>
  p {
    margin: 0 0 10px;
    font-size: var(--text-md);
    line-height: 1.5;
  }
  b {
    font-weight: 600;
  }
  .later {
    color: var(--color-text-subtle);
    font-size: var(--text-base);
  }
  footer {
    display: flex;
    justify-content: flex-end;
    gap: 12px;
    margin-top: 6px;
  }
</style>
