<script lang="ts">
  import { trackEvent } from '../analytics';
  import Window from '../ui/Window.svelte';
  import CatalogTooltipContent from '../tooltips/CatalogTooltipContent.svelte';
  import ItemIcon from './ItemIcon.svelte';
  import PlaceButtons from './PlaceButtons.svelte';
  import { useCatalogEntry } from './catalogEntryLoad.svelte';
  import type { ItemPlaces } from './itemPlaces.svelte';
  import type { CatalogEntry } from '../types';

  let {
    entry,
    navigate,
    close,
    opener,
    places,
  }: {
    entry: CatalogEntry;
    navigate: (id: string, view: 'recipes' | 'usages') => void;
    close: () => void;
    opener?: HTMLElement;
    places?: ItemPlaces;
  } = $props();
  const detail = useCatalogEntry(() => entry.id, true);
  function choose(view: 'recipes' | 'usages') {
    trackEvent('item_action_selected', { item_name: entry.name, view });
    const id = entry.id;
    const destination = navigate;
    close();
    destination(id, view);
  }
  function put(place: string) {
    const id = entry.id;
    const target = places;
    close();
    target?.put(place, id, 'menu');
  }
</script>

<Window
  name="item-action-dialog"
  title={entry.name}
  label={`Inspect ${entry.name}`}
  width={460}
  {close}
  {opener}
>
  {#snippet icon()}<span class="icon"><ItemIcon {entry} size={40} frame={false} /></span>{/snippet}
  <CatalogTooltipContent
    entry={detail.entry ?? entry}
    loading={detail.loading}
    error={detail.error}
    retry={() => detail.retry()}
  />
  <div class="actions">
    <button class="mc-button" onclick={() => choose('recipes')}>Recipes</button>
    <button class="mc-button" onclick={() => choose('usages')}>Usages</button>
  </div>
  {#if places}<PlaceButtons {places} {put} />{/if}
</Window>

<style>
  .icon {
    flex: none;
    pointer-events: none;
  }
  .actions {
    display: flex;
    flex: none;
    gap: 8px;
    margin-top: 14px;
  }
  .actions button {
    flex: 1;
  }
</style>
