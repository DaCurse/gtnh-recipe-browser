# Loading tooltips

The item list starts with names, icons and searchable text. The formatting of a tooltip comes later, with the item's
details.

**A tooltip is ready only when `DatasetRepository.entryFor` has finished.** Text and `rawTooltip` are there earlier, and
a plain tooltip has no color codes.

## Rules

- `catalogEntryLoad.svelte.ts` does the loading and cancelling for the item page and `FloatingCatalogTooltip.svelte`.
  The landing page, pickers, ingredients, machines and NEI views all use it.
- Dataset and item ID together say which entry is meant, so late answers for another item are dropped. Moving the
  pointer keeps the same load.
- `CatalogTooltip.svelte` draws what it is given.

|               | Floating tooltip                                     | Item page                                     |
| ------------- | ---------------------------------------------------- | --------------------------------------------- |
| Starts        | After 100 ms                                         | At once                                       |
| While loading | Nothing                                              | A text placeholder. The icon and recipes stay |
| On failure    | Nothing. Hovering again retries                      | "Try again"                                   |
| On leaving    | Stops waiting, without cancelling others who need it | Cancels                                       |

- Stored entries work offline.
- `special:` entries show their own text.
- `CatalogTooltipHover` tracks pointer and focus for the landing page, finder chips and alternatives. Removing a chip or
  changing the search ends the hover.
- Tooltips flip and move to stay inside the window.

## Check

```sh
npm run test:browser -- tooltip-hydration item-loading
```

- `tooltip-hydration` holds back real detail files. It checks hovers that end early, moving pointers, window edges,
  pickers, ingredients, chips and placeholders, and that a colored tooltip appears with its colors.
- `item-loading` checks selecting items and switching direction on a slow processor, on phone and desktop.
