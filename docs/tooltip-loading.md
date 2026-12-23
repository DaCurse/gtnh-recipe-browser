# Loading tooltips

The item list starts with names, icons and searchable text. The formatting of a tooltip comes later, with the item's details.

**A tooltip is ready only when `DatasetRepository.entryFor` has finished.** Text or `rawTooltip` being there proves
nothing, and a plain tooltip never gets a color code to wait for.

## Rules

- `catalogEntryLoad.svelte.ts` does the loading and cancelling for the item page and `FloatingCatalogTooltip.svelte`. The landing
  page, pickers, ingredients, machines and NEI views all use it.
- Dataset and item ID together say which entry is meant, so a late answer can't show another item. Moving the pointer or a new
  object for the same item doesn't load again.
- `CatalogTooltip.svelte` only draws. It never loads.

|               | Floating tooltip                                     | Item page                                     |
| ------------- | ---------------------------------------------------- | --------------------------------------------- |
| Starts        | After 100 ms                                         | At once                                       |
| While loading | Nothing                                              | A text placeholder. The icon and recipes stay |
| On failure    | Nothing. Hovering again retries                      | "Try again"                                   |
| On leaving    | Stops waiting, without cancelling others who need it | Cancels                                       |

- Stored entries work offline.
- `special:` entries have no details to load and show their own text.
- `CatalogTooltipHover` tracks pointer and focus for the landing page, finder chips and alternatives. Removing a chip or
  changing the search ends the hover.
- Tooltips flip and move to stay inside the window.

## Check

```sh
npm run test:browser -- tooltip-hydration item-loading
```

- `tooltip-hydration` holds back real detail files. It checks hovers that end early, moving pointers, window edges, pickers,
  ingredients, chips and placeholders, and that a colored tooltip never appears without its colors first.
- `item-loading` checks selecting items and switching direction on a slow processor, on phone and desktop.
