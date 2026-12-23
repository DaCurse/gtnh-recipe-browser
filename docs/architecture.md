# Architecture

Each feature owns its state. A small coordinator connects them.

| To learn about                  | Read                                                                                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Adding a GTNH version           | [Exporting](exporting.md), [comparing tabs with NEI](nei-tab-checklist.md)                                               |
| Recipe and NEI pages            | [Machine layouts](machine-recipe-ui.md), [NEI views](nei-special-integrations.md), [ores](gtneioreplugin-integration.md) |
| Which machines run a recipe     | [Machine crafters](machine-crafters.md)                                                                                  |
| Search and the item list        | [Search](search.md), [catalog policy](browser-catalog-policy.md)                                                         |
| Quests, tooltips, recipe chains | [Quest links](quest-item-navigation.md), [tooltips](tooltip-loading.md), [chains](recipe-chain.md)                       |
| Speed                           | [Startup performance](cached-startup-performance.md)                                                                     |
| Look and controls               | [`AGENTS.md`](../AGENTS.md#ui-conventions), [Minecraft controls](minecraft-controls.md)                                  |
| Running the site                | [GitHub Pages](github-pages.md), [analytics and feedback](analytics-and-feedback.md)                                     |

## Code layout

| Path under `src/`                                                     | Holds                                                                 |
| --------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `App.svelte`                                                          | Keeps the screen in step with the address and wires features together |
| `lib/landing`, `catalog`, `recipes`, `special`, `finder`, `questbook` | One feature each: its views, state and data helpers                   |
| `lib/items`, `tooltips`                                               | How items look and react everywhere                                   |
| `lib/search`                                                          | Search syntax and controls                                            |
| `lib/dataset`, `export`                                               | Loading and storing datasets, downloads                               |
| `lib/shell`, `ui`                                                     | The app frame, shared controls                                        |

- `App.svelte` doesn't implement search workers, recipe loading or dataset management.
- `shell/navigation.ts` turns an address into one `Route` and back.
- `dataset/datasetSession.svelte.ts` loads the shown dataset. When loads overlap, the last one wins.
- The landing page and the item list share one startup load. A worker verifies, decodes and groups the records.
- The landing carousel samples item families from a limited set of icon sheets and reserves its space while loading.
- On touch, the previewed item stays fixed until dismissed, so a cycling ingredient can't change before it is opened.

## Reading a dataset

UI code uses `DatasetRepository` and `types.ts`, never the packed records. Behind the repository:

| Module                      | Job                                                        |
| --------------------------- | ---------------------------------------------------------- |
| `datasetSchema.ts`          | Shapes of the manifest and the MessagePack records         |
| `datasetAssets.ts`          | Verified reads from network or cache, decompression        |
| `storage.ts`                | IndexedDB: verified files and a small index of their sizes |
| `preparedCatalogCache.ts`   | Ready-to-use catalogs and search documents, as JSON chunks |
| `catalogMaterialization.ts` | Light entries for browsing and search                      |
| `packedRelations.ts`        | Shares repeated relation lists                             |
| `recordPages.ts`            | Rebuilds complete logical files from pages                 |
| `recipeMaterialization.ts`  | Turns packed recipes into the ones the UI shows            |
| `specialData.ts`            | Records of the special NEI views                           |

### What loads when

1. **Startup** loads metadata, browse entries with icon and tooltip-text references, recipe types and special
   categories. It never loads details, groups, recipes or special records.
2. **Selecting an item** loads its details with `entryFor(id, signal)`. The result is kept and laid over the light
   entry. Leaving cancels it. The page shows its tabs and a loading bar meanwhile.
3. **Opening a tab** loads recipe or special records. Recipes load the ingredient groups of the matching side first,
   and the groups needed for display only for recipes that match.

- Match scopes, record relationships, machine capabilities and tab counts are computed when the pack is built.
- Tooltip text is stored once at startup. The formatting comes with the details and restores the tooltip exactly.
- Ordinary NBT is a stable fingerprint. CropsNH seeds keep theirs in the browse records, because picking a variant needs it.
- Unlocalized names aren't published. Item numbers come from the [catalog order file](search.md#order-of-items).
- Special views share the loading, cancelling, offline and deletion code of recipes. Icons that only they use are in
  the catalog but not searchable.

### Recipes that arrive in pieces

- Tabs fill in while pieces load. Downloads wait for all of them.
- The first tab is known only when every recipe is in, so until then the page shows its loading bar and no open tab.
  Picking a tab lists what has arrived. Datasets without the NEI registry open the first recipe's tab at once.
- Lookups that run at the same time apply each piece once.
- SHA-256 uses the browser's Web Crypto where available.
- The recipe worker gets only the catalog data it needs and builds search documents for the first real query.

`npm run test:browser -- recipe-streaming` checks this with real data.

## Dataset format

Format 7 is the only format. The app reads only `versions-v7.json`.

### Files

- **A manifest is complete on its own.** It never needs another dataset, a patch chain or a base.
- **Files are named by their SHA-256** in `public/assets/sha256/` and never change. Datasets share identical files.
- **Pages** are 4 MiB gzip files with a MessagePack array of encoded records. **Shards** are logical lists of records
  picked from pages. A shard's ID is separate from the hash of its content.
- The manifest picks records with base64 varint triples. Page hashes and rebuilt shard hashes are both verified.
- `part` and order fields are for display. They aren't identity.

### Reuse between datasets

- A new build keeps the location of unchanged records and writes only new records to new pages.
- Removed records are left out of the selection. Their unused bytes stay in the page.
- A recipe page, special page or icon sheet that is less than half used is left behind, and its needed content is
  written again.
- Pages with old startup records may be replaced to meet the startup size limit.
- Reuse stays within one load family: bootstrap, goods details, ingredient groups, recipes, special. Details and groups
  also stay within their partition, so selecting an item opens few pages.
- NEI pages are stored compactly (`packedSpecial.ts`): long goods lists are shared, and fields that follow from others
  are left out.

### Partitions

Recipes are split within their recipe type. Goods and special records use the same prefix routing, a hash-prefix tree.

- **Published prefixes are permanent.** A later dataset may add descendants, but never merges, reassigns or rebuilds a
  prefix. Publishing compares the prefix map with every existing manifest and refuses a violation or a changed size target.
- A partition with one record above the size target is marked `oversizedSingleton`. If that record is a secondary
  index, make it a record family of its own.
- Chunk boundaries computed from content move after insertions, so they can't replace this routing.

### Icons

- Identical pictures are stored once, in WebP sheets 1024px wide. The catalog maps an owner to a sheet and cell.
- Icons are 64px, as the game export draws them. 2.8.0 has 32px icons. The manifest states the size.
- Changed icons get new cells in new sheets, so old ones stay valid.

## Storage in the browser

- The service worker stores only the app itself. Datasets and icon sheets are in IndexedDB, so deleting a dataset and
  showing its size stay exact.
- Files are stored by hash. Two datasets with the same file keep one copy, and deleting a dataset removes only the
  files that no other dataset uses.
- `runtime-cache` holds data that can be rebuilt: prepared catalogs, search documents and decoded pieces. It trades
  disk space for fast starts.
  - Prepared data is written in small JSON chunks. A final header completes it. If a chunk is missing, the app uses the
    verified source again.
  - Its key contains the app's projection version, the manifest hash and address, and the catalog order's hash.
  - It is deleted with its dataset. A full disk doesn't stop browsing.
- Dataset sizes and download estimates count source files only. The browser's own storage number includes the cache.
- Search data is read or built on the first query. The item list draws 60 tiles at a time.

### Switching versions

- The current dataset lends the new one everything already loaded with the same hash and identity. The new one checks
  it against its own manifest.
- Only the manifest and catalog load at once. The rest stays lazy.
- Files already in storage are assigned to the new dataset, so a download skips them and a deletion keeps them.

### Startup with stored data

- The version index and the check for a new app each get 150 ms. After that the stored data is used and the check
  goes on in the background.
- A manifest never changes, so it is checked again without delaying anything.
- Offline, the stored selection opens without waiting for a timeout.

### Updating the app

- The generated service worker contains a takeover hook. It moves windows of old app versions to the new one with
  their address, even when they are stuck loading.
- Current windows answer its probe before the heavy work, so a slow device isn't mistaken for an old version. They
  reload once when the worker changes.
- After a successful start, stored rows of retired datasets of the same version are replaced. Files still in use are kept.

## Moving visitors to a new version

`versions-v7.json` holds a rollout number that only goes up, and its target dataset.

1. `startupRollout` remembers the stored selection and what the address asks for.
2. The app starts with stored data and waits for a fresh index in the background.
3. `DatasetSession.start` applies a new rollout in the same visit and keeps the selected item and address.

- A version the user picks in the meantime wins. So does a link to another version.
- The rollout counts as done only when a verified catalog is active, or the user's own choice was kept. The stored
  number never goes down.
- If the target fails to load, the app stays on the stored dataset and tries again next visit.
- Old datasets and retired links lead to a published dataset of a compatible version before anything loads.

`startup-rollout`, `deferred-rollout` and `cached-startup` in `tests/browser/` check this. Only the last one uses the
real service worker.

## Recipe Finder

- `page=finder` keeps exact IDs in repeated `input` and `output` parameters, so refresh, history and sharing work.
- The item picker is the item list with its variant picker.
- `findRecipes` starts from the chosen item with the fewest recipe pieces. `matchesRecipeConstraints` then checks every
  item on its side, including accepted alternatives. Extra slots and amounts don't matter.
- Without a choice nothing loads. An item without recipes gives no results.
- It covers ordinary recipes of every type, not special NEI views.
- Results come in pages of 20, with a machine filter. A new query cancels the old one.
- Adding a condition filters the finished results in memory. Removing one may load again.

`tests/browser/recipe-finder.mjs` checks it against the item page.

## Recipe Chain

| File                         | Job                                                                  |
| ---------------------------- | -------------------------------------------------------------------- |
| `RecipeChain.svelte`         | The view                                                             |
| `recipeChainState.svelte.ts` | Owns the worker, the index, cancelling and loading a route's recipes |
| `recipeChain.ts`             | The graph and the strict solver. No UI                               |
| `recipeChainExtras.ts`       | The search that allows other ingredients                             |
| `recipeChain.worker.ts`      | Unpacks, checks and searches the graph off the main thread           |

`tools/build-chain-index.ts` makes the index from published records. It loads only for this page. See
[Recipe chains](recipe-chain.md) for the rules and limits.

## Export tools

- `export.ts` is the whole export as one command. `stages.ts` records each step's inputs and outputs, so a repeated
  command continues.
- `direct-runtime.ts` starts the game from the official archive's own launcher data: verified libraries, natives,
  assets, arguments and main class. It needs no installed launcher. A release profile pins only the archive's address,
  size and SHA-256.
- `client.ts` runs the game. It accepts an export only after a clean exit, a `complete` status and every output file.
- `processing.ts` builds the browser pack and compares it with the last recorded export.
- `RuntimeSpecialAdapter.java` reads the mods' registries. `ExportAutomationController.java` creates a throwaway world
  and starts when the player and NEI are ready.
- Our exporter code stays outside both read-only submodules.
- Special records are data, not screenshots. Diagrams use the positions, lines and labels of the game's own layout.

## Rules for changes

- The feature that uses a worker starts, cancels and ends it.
- When a file takes on unrelated work, make a new module.
- Keep raw exporter fields even when the UI doesn't show them.
- Never import from `public/data/` or a submodule.
- Code in `tools/` doesn't use browser storage or UI modules.
- Reusable test builders go in `tests/support/`, fixed compatibility data in `tests/fixtures/`.
- `npm run quality` must pass. For `npm run deadcode`, name real dynamic entry points instead of ignoring folders.
