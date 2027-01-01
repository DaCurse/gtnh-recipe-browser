<script lang="ts">
  import Window from '../ui/Window.svelte';
  import ItemActionRow from './ItemActionRow.svelte';
  import PlaceButtons from './PlaceButtons.svelte';
  import { useItemPlaces } from './itemPlaces.svelte';
  import { oreDictionaryName } from './oreDictionaryName';
  import type { CatalogEntry } from '../types';
  let {
    item,
    group,
    choose,
    close,
  }: {
    item: CatalogEntry;
    /** The ore dictionary entry or ingredient group the item was picked from. */
    group: CatalogEntry;
    choose: (id: string, view: 'recipes' | 'usages') => void;
    close: () => void;
  } = $props();
  const places = useItemPlaces();
  const count = $derived(group.members?.length ?? 0);
  const actions = (id: string) => [
    { label: 'Recipes', run: () => choose(id, 'recipes') },
    { label: 'Usages', run: () => choose(id, 'usages') },
  ];
</script>

<Window name="ore-choice" title="This item or any match?" {close}>
  <ItemActionRow entry={item} note="Just this one" actions={actions(item.id)} />
  <ItemActionRow
    entry={item}
    name={group.kind === 'oreDict' ? oreDictionaryName(group.id) : group.name}
    symbol={group.kind === 'oreDict'}
    note={`Any of ${count.toLocaleString()} ${count === 1 ? 'item' : 'items'}`}
    actions={actions(group.id)}
  />
  <PlaceButtons
    {places}
    label={`Add ${item.name} to`}
    put={(place) => {
      const { id } = item;
      close();
      places.put(place, id, 'menu');
    }}
  />
</Window>
