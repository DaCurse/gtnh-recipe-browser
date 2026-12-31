# Architecture

Each feature owns its state. A small coordinator connects them.

| To learn about                  | Read                                                                                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Adding a GTNH version           | [Exporting](exporting.md), [comparing tabs with NEI](nei-tab-checklist.md)                                               |
| Recipe and NEI pages            | [Machine layouts](machine-recipe-ui.md), [NEI views](nei-special-integrations.md), [ores](gtneioreplugin-integration.md) |
| Which machines run a recipe     | [Machine crafters](machine-crafters.md)                                                                                  |
| Search and the item list        | [Search](search.md), [catalog policy](browser-catalog-policy.md)                                                         |
| Quests, tooltips, recipe chains | [Quest links](quest-item-navigation.md), [tooltips](tooltip-loading.md), [chains](recipe-chain.md)                       |
| 3D multiblocks                  | [Multiblock Structure](multiblocks.md)                                                                                   |
| Pages for search engines        | [Topic pages](topic-pages.md)                                                                                            |
| Mobs in quests and Mob Info     | [Mobs](mobs.md)                                                                                                          |
| Files of a dataset              | [Dataset store](dataset-store.md)                                                                                        |
| Speed                           | [Startup performance](cached-startup-performance.md)                                                                     |
| Look and controls               | [`AGENTS.md`](../AGENTS.md#ui-conventions), [Minecraft controls](minecraft-controls.md)                                  |
| Running the site                | [GitHub Pages](github-pages.md), [analytics and feedback](analytics-and-feedback.md)                                     |

## Code layout

| Path under `src/`                                                                    | Holds                                                                 |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| `App.svelte`                                                                         | Keeps the screen in step with the address and wires features together |
| `lib/landing`, `catalog`, `recipes`, `special`, `finder`, `questbook`, `multiblocks` | One feature each: its views, state and data helpers                   |
| `lib/items`, `tooltips`                                                              | How items look and react everywhere                                   |
| `lib/search`                                                                         | Search syntax and controls                                            |
| `lib/dataset`, `export`                                                              | Loading and storing datasets, downloads                               |
| `lib/shell`, `ui`                                                                    | The app frame, shared controls                                        |

- `shell/navigation.ts` turns an address into one `Route` and back.
- `dataset/datasetSession.svelte.ts` loads the shown dataset. When loads overlap, the last one wins.
- The landing page and the item list share one startup load. A worker verifies, decodes and groups the records.
- The landing carousel samples item families from a limited set of icon sheets and reserves its space while loading.
- On touch, the previewed item stays fixed until dismissed, so the ingredient you open is the one you saw.

## Reading a dataset

UI code reads through `DatasetRepository` and `types.ts`. Behind the repository:

| Module                      | Job                                                        |
| --------------------------- | ---------------------------------------------------------- |
| `datasetSource.ts`          | Opens a version in the store                               |
| `datasetSchema.ts`          | Shapes of the manifest and the MessagePack records         |
| `datasetAssets.ts`          | Verified reads from network or cache, decompression        |
| `storage.ts`                | IndexedDB: verified files and a small index of their sizes |
| `preparedCatalogCache.ts`   | Ready-to-use catalogs and search documents, as JSON chunks |
| `catalogMaterialization.ts` | Light entries for browsing and search                      |
| `packedRelations.ts`        | Shares repeated relation lists                             |
| `recipeMaterialization.ts`  | Turns packed recipes into the ones the UI shows            |
| `specialData.ts`            | Records of the special NEI views                           |

### What loads when

1. **Startup** loads metadata, browse entries with icon and tooltip-text references, recipe types and special
   categories.
2. **Selecting an item** loads its details with `entryFor(id, signal)`. The result is kept and laid over the light
   entry. Leaving cancels it. The page shows its tabs and a loading bar meanwhile.
3. **Opening a tab** loads recipe or special records. Recipes load the ingredient groups of the matching side first, and
   the groups needed for display only for recipes that match.

- Match scopes, record relationships, machine capabilities and tab counts are computed when the pack is built.
- Tooltip text is stored once at startup. The formatting comes with the details and restores the tooltip exactly.
- Ordinary NBT is a stable fingerprint. CropsNH seeds keep theirs in the browse records, because picking a variant needs
  it.
- Item numbers come from the [catalog order file](search.md#order-of-items).
- Special views share the loading, cancelling, offline and deletion code of recipes. Icons that only they use are in the
  catalog and left out of search.

### Recipes that arrive in pieces

- Tabs fill in while pieces load. Downloads wait for all of them.
- The first tab is known only when every recipe is in, so until then the page shows its loading bar. Picking a tab lists
  what has arrived. Datasets without the NEI registry open the first recipe's tab at once.
- Lookups that run at the same time apply each piece once.
- SHA-256 uses the browser's Web Crypto where available.
- The recipe worker gets only the catalog data it needs and builds search documents for the first real query.

`npm run test:browser -- recipe-streaming` checks this with real data.

## Datasets

All versions share one store of data and icons, so a version adds only what is new. The app reads the
[dataset store](dataset-store.md), listed in `versions-v8.json`.

The export builds a version as a **pack** first, in its work folder, and adds that to the store. The rest of this section
describes the pack.

### Files

- **Pages** are 4 MiB gzip files with a MessagePack array of encoded records. **Shards** are logical lists of records
  picked from pages. A shard's ID is separate from the hash of its content.
- The manifest picks records with base64 varint triples. Page hashes and rebuilt shard hashes are both verified.
- `part` and order fields are for display.
- NEI pages are stored compactly (`packedSpecial.ts`): long goods lists are shared, and fields that follow from others
  are left out.

### Partitions

Recipes are split within their recipe type. Goods and special records use the same prefix routing, a hash-prefix tree.

- **Published prefixes are permanent.** A later dataset may add descendants, but never merges, reassigns or rebuilds a
  prefix, so versions keep sharing parts of the store. The export builds on the prefixes of every stored version and
  refuses a violation or a changed size target.
- A partition with one record above the size target is marked `oversizedSingleton`. If that record is a secondary index,
  make it a record family of its own.

### Icons

- Identical pictures are stored once, in WebP sheets 1024px wide. The catalog maps an owner to a sheet and cell.
- Icons are 64px, as the game export draws them.

## Storage in the browser

- The service worker stores the app itself. Datasets and icon sheets are in IndexedDB, so deleting a dataset and showing
  its size stay exact.
- Files and parts of files are stored by hash. Two datasets with the same one keep one copy, and deleting a dataset removes only the files
  that no other dataset uses.
- `runtime-cache` holds data that can be rebuilt: prepared catalogs and search documents. It trades disk space for fast
  starts.
  - Prepared data is written in small JSON chunks. A final header completes it. If a chunk is missing, the app uses the
    verified source again.
  - Its key contains the app's projection version and the address of the dataset's description, which has a hash.
  - Only the open version has it. Browsing also works with a full disk.
- After a start, `removeLeftovers` deletes every file that no stored dataset, published version or questbook uses. It runs
  when something new was published and after an interrupted replacement.
- Dataset sizes and download estimates count source files. The browser's own storage number includes the cache.
- Search data is read or built on the first query. The item list draws 60 tiles at a time.

### Switching versions

- The manifest and catalog load at once, the rest when needed.
- Files already in storage are assigned to the new dataset, so a download skips them and a deletion keeps them.

### Startup with stored data

- The version index and the check for a new app each get 150 ms. After that the stored data is used and the check goes
  on in the background.
- The stored manifest is checked again in the background.
- Offline, the stored selection opens at once.

### Broken connections

- `datasetAssets.ts` asks twice more, after 1 and 3 seconds, when a download breaks. It doesn't when the device is
  offline, when the server answers with an error or when a saved copy will do.
- If the items still didn't load, the app tries again when the connection returns or the visitor comes back to the tab.

### Updating the app

- The generated service worker contains a takeover hook. It moves windows of old app versions to the new one with their
  address, even when they are stuck loading.
- Current windows answer its probe before the heavy work, which tells a slow device from an old version. They reload
  once when the worker changes.
- After a successful start, stored rows of retired datasets of the same version are replaced. Files still in use are
  kept.

## Moving visitors to a new version

The version list holds a rising rollout number and its target dataset.

1. `startupRollout` remembers the stored selection and what the address asks for.
2. The app starts with stored data and waits for a fresh index in the background.
3. `DatasetSession.start` applies a new rollout in the same visit and keeps the selected item and address.

New data for a published version keeps the rollout number, so visitors stay on their version. `DatasetSession.start`
opens the new data in the same visit.

- A version the user picks in the meantime wins. So does a link to another version.
- The rollout counts as done only when a verified catalog is active, or the user's own choice was kept.
- If the target or the new data fails to load, the app stays on the stored dataset and tries again next visit.
- Old datasets and retired links lead to a published dataset of a compatible version before anything loads.
- A link can name just the GTNH version, such as `?version=2.8.0`. For an unpublished version the app says so and offers
  the latest one.
- The page of an item that the open version lacks keeps the address and offers the latest version if that has the item.

`startup-rollout`, `deferred-rollout` and `cached-startup` in `tests/browser/` check this. The last one uses the real
service worker.

## Recipe Finder

- `page=finder` keeps exact IDs in repeated `input` and `output` parameters, so refresh, history and sharing work.
- The item picker is the item list with its variant picker.
- `findRecipes` starts from the chosen item with the fewest recipe pieces. `matchesRecipeConstraints` then checks every
  item on its side, including accepted alternatives, whatever the amounts and other slots.
- Loading starts with the first chosen item. It covers ordinary recipes of every type.
- Results come in pages of 20, with a machine filter. A new query cancels the old one.
- Adding a condition filters the finished results in memory. Removing one may load again.
- All machines together show one recipe each. Above it, one line of icons that scrolls sideways has the others, by what
  they are made from (or make). One recipe of each kind comes first. Then come those with the same result that swap
  one ingredient or a circuit, with that small in the corner, and larger batches, such as nine ores at once.
  `finder/recipeChoices.ts` decides that from the found recipes alone. What NEI lists as recycling comes last. A
  machine's own tab lists every recipe. Results arrive machine by machine, so a finished machine never changes while the
  rest load, and the last one waits until the next begins.

`tests/browser/recipe-finder.mjs` checks it against the item page.

## Recipe Chain

| File                         | Job                                                                  |
| ---------------------------- | -------------------------------------------------------------------- |
| `RecipeChain.svelte`         | The view                                                             |
| `recipeChainState.svelte.ts` | Owns the worker, the index, cancelling and loading a route's recipes |
| `recipeChain.ts`             | The graph and the strict solver                                      |
| `recipeChainExtras.ts`       | The search that allows other ingredients                             |
| `recipeChain.worker.ts`      | Unpacks, checks and searches the graph off the main thread           |

The graph is a part of the dataset store. It loads with this page. See
[Recipe chains](recipe-chain.md) for the rules and limits.

## Export tools

- `export.ts` is the whole export as one command. `stages.ts` records each step's inputs and outputs, so a repeated
  command continues.
- `direct-runtime.ts` starts the game from the official archive's own launcher data: verified libraries, natives,
  assets, arguments and main class. A release profile pins the archive's address, size and SHA-256.
- `client.ts` runs the game. It accepts an export only after a clean exit, a `complete` status and every output file.
- `processing.ts` builds the browser pack and compares it with the last recorded export.
- `RuntimeSpecialAdapter.java` reads the mods' registries. `ExportAutomationController.java` creates a throwaway world
  and starts when the player and NEI are ready.
- Our exporter code stays outside both read-only submodules.
- Special records are data. Diagrams use the positions, lines and labels of the game's own layout.

## Rules for changes

- The feature that uses a worker starts, cancels and ends it.
- When a file takes on unrelated work, make a new module.
- Keep all raw exporter fields, shown or hidden.
- Never import from `public/store/` or a submodule.
- Keep browser storage and UI modules out of `tools/`.
- Reusable test builders go in `tests/support/`, fixed compatibility data in `tests/fixtures/`.
- `npm run quality` must pass. For `npm run deadcode`, name real dynamic entry points instead of ignoring folders.
