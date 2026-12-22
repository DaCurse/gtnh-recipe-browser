# Application Architecture

The browser is organized around feature-owned state and a small application coordinator.

## Runtime layers

`src/App.svelte` keeps what is on screen in step with the address and wires the features together. It should not implement search workers, recipe loading, or dataset management. `shell/navigation.ts` turns an address into one `Route` and back; `dataset/datasetSession.svelte.ts` loads the shown dataset, where the last of overlapping loads wins.

Under `src/lib/`, each feature keeps its views, state, and data helpers together. The main browsing features are `landing/`, `catalog/`, `recipes/`, `special/`, `finder/`, and `questbook/`. Cross-feature item presentation and interaction live in `items/` and `tooltips/`. Search syntax and controls live in `search/`, dataset loading and storage in `dataset/`, and downloads in `export/`. The app frame lives in `shell/` and shared visual controls in `ui/`, whose design rules are in [`AGENTS.md`](../AGENTS.md#ui-conventions).

The landing page and item catalogue share a single startup load. Cold startup verifies, decodes,
and groups records in a worker. Cold and cached startup share the index builder so views can reuse
the resulting lookups. The landing carousel samples item families within a bounded set of sprite
sheets and reserves its row space while the catalogue loads.

Item previews share [tooltip readiness and cancellation](tooltip-loading.md). On touch, the item
shown under the finger stays fixed until dismissal, so a cycling ingredient cannot change between
preview and activation.

See [search syntax](search.md), [native machine layouts](machine-recipe-ui.md),
[machine families](machine-crafters.md), and [special NEI views](nei-special-integrations.md) for
feature-specific behavior and source references.

## Dataset boundary

`DatasetRepository` is the public client-data facade. Its supporting modules have narrower contracts:

- `datasetSchema.ts` defines immutable manifest and MessagePack wire shapes.
- `datasetAssets.ts` performs verified network/cache reads and decompression.
- `storage.ts` owns versioned IndexedDB records for verified blobs and a lightweight size index.
- `preparedCatalogCache.ts` persists CPU-ready catalogs and search documents as bounded JSON chunks.
- `catalogMaterialization.ts` projects lightweight goods and group stubs for browse/search.
- `packedRelations.ts` interns repeated relation lists; `recordPages.ts` reconstructs complete logical assets.
- `recipeMaterialization.ts` converts packed recipes into display-domain recipes.
- `specialData.ts` defines and normalizes the discriminated display records
  used by the special cards.

GregTech ore special pages follow the embedded GTNEIOrePlugin in
GT5-Unofficial. See [`gtneioreplugin-integration.md`](gtneioreplugin-integration.md)
for the reusable handler/helper map, dimension-display IDs, and probability
semantics; future GT ore or dimension-stat requests should start there.
For the other NEI special categories, use the handler/icon anchors in
[`nei-special-integrations.md`](nei-special-integrations.md).

The service worker precaches only the application shell. Immutable dataset bytes,
and on-demand icon sheets stay in IndexedDB so
dataset deletion and storage accounting remain explicit. Recipe shards remain
lazy and are decoded only when a tab needs them.

Canonical catalogs declare `specialViewTypes`. Goods reference
production and usage special shards separately, using the same Recipes/Usages
direction as normal recipes. `DatasetRepository` is still the only component
which reads those immutable shards. Special tabs therefore share verified asset
loading, request cancellation, offline accounting, and dataset deletion without
exposing packed wire records to Svelte components. Service icons referenced only
by special views are retained in the catalog but remain non-searchable.

Format 7 is the canonical shared-data pack path. A dataset manifest remains complete and
independently selectable, but its asset descriptors can point at immutable,
full-SHA-256-named objects in the global `assets/sha256/` store. Reusable payloads
carry schema/kind and stable logical-shard metadata rather than a dataset owner;
membership in the manifest, the object SHA, and runtime schema checks provide
ownership and integrity. A logical shard ID is separate from its current content
hash. Logical shards select runs of complete encoded records from immutable
4-MiB record pages. Pages are gzip-compressed MessagePack arrays of binary
record values. Manifest selectors are base64 unsigned-varint triples. A later build reuses existing
record locations and writes new records into new pages; its manifest lists every physical page it needs.
Bootstrap-only compaction may replace pages containing superseded records to meet the startup budget;
the predecessor pages remain immutable and unrelated fully referenced pages are retained.
It never needs another dataset's manifest, a patch chain, or a base dataset.
Deleted records are omitted by the selectors; unused bytes in a retained page
are the bounded tradeoff for keeping object counts and requests practical. The bound for
recipe pages, special pages and icon sheets is half: an object less used than that is left behind
and its needed content is written again. NEI page records are stored compactly (`packedSpecial.ts`): long goods
lists are separate records shared by reference, and fields that follow from others are left out.
Both physical page hashes and reconstructed logical-shard hashes are verified.
`part` and ordering fields are presentation metadata, not semantic identity.

Recipes are partitioned inside stable recipe-type namespaces. Goods and special
records use the same deterministic prefix routing where it is useful, while
icons deduplicate canonical RGBA pixels into frozen WebP sheets. Sheets are 1024px wide and hold
the icons at the 64px the game export draws them (2.8.0 has 32px icons); the manifest states the
size, so the app needs no other information. The catalog
maps an owner to a sheet SHA and cell; changed pixels receive new cells in new
sheets without invalidating unchanged sprites. The shared layout is a persistent
union hash-prefix trie: every published prefix is append-only. Existing prefixes
retain their meaning forever; later datasets may keep a prefix or add descendants
to it, but may never merge, reassign, or rebuild published prefixes because a
later dataset is smaller or differently distributed. A partition containing one
record that is still above the byte target is explicitly marked as an
`oversizedSingleton` and remains above the cap. If the payload is a large
secondary index, model that index as a separate record family instead; never
distort the trie to hide the exception. Independently computed content-defined
chunk boundaries move after insertions and cannot replace stable logical routing. Format-7 manifests carry the compact prefix
map and its fingerprint; publishing compares it with every existing format-7
manifest and rejects removal, reassignment, or a changed target cap.

The browser cache is already physical and SHA-keyed. Installing two manifests
stores one copy of an identical object; dataset state records which hashes each
dataset references, and deletion removes only hashes no other dataset references.
Offline progress and the manager report both logical dataset totals and physical
cache bytes, so shared objects are not counted twice. Startup favors CPU and latency over minimum disk usage. In addition to verified
compressed pages and sheets, IndexedDB stores prepared catalog entries and variant
grouping, normalized search documents, and decoded lazy shards in `runtime-cache`.
Prepared catalogs and search documents use small UTF-8 JSON buffers to avoid blocking
native structured-clone operations and browser per-record size limits. A final header
commits each complete projection; missing chunks fall back to verified source data.
The prepared catalog key includes an application projection version, manifest SHA,
and resolved manifest URL, so a changed projection, dataset revision, or asset base
cannot reuse stale display data. These disposable caches can be rebuilt from verified
source bytes. Search data is read or built progressively only on the first query;
blank browsing uses the already sorted catalog and renders 60 tiles per batch.
Lazy shards are cached only after selection and validation. Dataset deletion removes
its projections along with its source references. Quota failures leave browsing usable.
Browser storage usage includes these projections; immutable-object accounting and
offline download estimates describe source assets only. A lightweight size index
avoids reading binary data to display source usage. Decoded pages also remain in bounded memory.

Cached startups give version-index revalidation 150 ms before using saved metadata,
while immutable manifest revalidation runs in the background without delaying
browsing. The shell update check is likewise bounded to 150 ms; a later activating
worker still performs takeover. Current shells announce readiness before catalog work
so a busy slow-device client is not mistaken for a legacy window. Fresh metadata is saved for subsequent startup
and availability checks. Offline or stalled-network refreshes retain their selected
catalog and do not wait for a network timeout.

When switching versions, the active repository lends the replacement any
lazy detail, group, recipe, or special shard promises whose SHA and
logical identity match. The replacement validates them against its own
manifest and catalog, so this is an in-memory acceleration rather than a
cross-version dependency. The switch loads the target manifest and catalog,
then leaves recipe and special shards lazy; only target data that is not already
cached or loaded is read.
After the target manifest is known, its dataset row also adopts any matching
hashes already present in the physical cache. That keeps shared blobs owned by
both manifests during later deletion and lets an offline install skip them in
one indexed lookup rather than probing every descriptor separately.

Format-7 bootstrap contains core metadata, browse goods with icon references and tooltip-text references,
recipe types, and special-category metadata. It never selects detail, group, recipe, or special pages.
Physical record reuse is scoped by load family: bootstrap, goods-details, ingredient-groups, recipes, special.
Detail/group partitions additionally isolate reuse within their logical partition to bound selection fan-out.

`DatasetRepository.entryFor(id, signal)` hydrates and memoizes one detail partition. The application overlays
that immutable result on the lightweight selected entry and cancels stale navigation. Recipe and special
loaders call this boundary themselves. Recipe batches hydrate the matching-side ingredient groups before filtering, then load presentation
groups only for matching recipes. Production fallbacks reference their effective ore dictionary instead
of duplicating its membership in every goods row; that group loads when recipes or special results need it.
Matching scopes, shard relationships, and machine capabilities are computed at build time. Special tabs
use precomputed per-category lookup counts; full handler lookup IDs remain in lazy special records.
Tooltip text is stored once in bootstrap, with lazy formatting spans restoring the selected tooltip losslessly.
Unlocalized names are not published; numeric registry IDs are supplied by the verified catalogue-order companion. Ordinary NBT is represented by a stable
variant fingerprint; CropsNH state remains in browse records because seed variants require it before selection.

The shell reads only `versions-v7.json`. The temporary v6 public packs and old version index are retired.
The generated worker imports a takeover hook that navigates legacy windows
after successful shell activation, preserving their URLs even when catalog loading is stalled. Current shells
answer its probe and reload once on controller replacement. Startup registers and checks the worker before
loading data, with a 150-millisecond startup budget for unavailable update servers. Canonical build, verification,
and publication are v7-only. Cache bookkeeping version 3 migrates same-semantic-version obsolete rows
only after successful bootstrap load, retaining shared hashes and pruning only those rows' unreferenced blobs.
Each v7 manifest remains independently selectable. Prepared catalogs and decoded lazy shards are cached
per dataset; identical immutable downloads remain shared by hash. The detail pane mounts immediately on
selection, displaying its tabs and loading indicator while details hydrate and recipe search initializes.

Special records are data, not exported screenshots. Diagram tabs such as ore processing draw the
positions, lines and labels that the game's own layout produced.

UI code should depend on `DatasetRepository` and `types.ts`, not packed wire interfaces. Pack-generation code under `tools/` remains independent from browser storage and UI modules.

## Export runtime boundary

`tools/data-export/direct-runtime.ts` resolves the ordered MultiMC component
metadata embedded in an official GTNH archive into a direct JVM launch: verified
libraries, the platform-native classifier, assets, natives, JVM arguments, game
arguments, and main class. It does not depend on a locally installed launcher.
The reviewed version profile pins only the official archive URL, byte size, and
SHA-256; runtime components continue to come from that signed-off archive shape.

`export.ts` is the whole export as one command. `stages.ts` records the inputs
and outputs of each step, so a repeated command continues instead of starting
over. `client.ts` runs the game: it needs a clean JVM exit, an explicit
`complete` status and every output file before it accepts an export.
`processing.ts` derives the browser pack and compares it with the last recorded
export.

The exporter overlay remains source-controlled outside both read-only
submodules. `RuntimeSpecialAdapter.java` reads the pinned live mod registries;
`ExportAutomationController.java` creates a disposable integrated world and
starts NESQL only after the client player and NEI item registry are ready.

## Maintenance rules

- Keep worker lifecycle and cancellation with the feature that consumes the worker.
- Prefer a new focused module when a file begins owning unrelated UI, storage, routing, and transformation behavior.
- Preserve raw exporter fields even when the current UI does not display them.
- Never import from generated `public/data/` assets or the read-only upstream submodule.
- Move reusable test builders to `tests/support/`; keep immutable compatibility data in `tests/fixtures/`.

Run `npm run quality` before committing. `npm run deadcode` must remain clean; configure genuine dynamic entry points explicitly instead of broadly ignoring source directories.

## One-time release switching

`versions-v7.json` publishes a monotonically increasing rollout epoch and target dataset.
Startup still uses a short cached-index budget, so an unavailable server cannot delay cached browsing.
`DatasetRepository.startupRollout` captures the saved selection and URL intent before activation, then
waits for a fresh index in the background. `DatasetSession.start` applies a newly received pending rollout in the
same visit, preserving the selected item and URL state. A load sequence guard lets a successful manual
switch made during the network request win instead. Explicit different-version links remain deliberate choices.
Legacy cache rows and retired links resolve to a published compatible version before any manifest fetch.

The epoch is acknowledged only after a verified catalog is active, or when an already active verified
choice is deliberately preserved. Acknowledgement never lowers a newer recorded epoch. If the target
bootstrap is unavailable, startup falls back to the usable active cache without acknowledging the new
rollout, so it can retry on a later visit. Subsequent deliberate version choices acknowledge the current
policy and are not overridden repeatedly.

`tests/browser/startup-rollout.mjs` holds the network index until the old cached page is ready, then verifies the
same-visit automatic switch and later choice persistence. `tests/browser/deferred-rollout.mjs` covers target
failure and manual choice during the held request. These synthetic index-routing checks block service
workers; `tests/browser/cached-startup.mjs` separately exercises the production service worker and offline cache.

## Recipe chunk loading

Recipe tabs fill in while chunks load; exports wait for every chunk. The first tab is known only once
every recipe is in, so until then the page shows its loading bar with no tab open. Picking a tab lists
what has arrived. Datasets without the NEI registry open the first recipe's tab at once.
Concurrent lookups apply each hydrated partition once. Physical assets retain size and SHA-256
verification, using asynchronous native Web Crypto where available and a synchronous fallback.
Cache ownership is recorded atomically in batches without rereading already-owned blobs.
The recipe worker receives only referenced catalog metadata and lazily builds search documents
for nonempty queries; blank browsing pages the ordered raw records. `npm run test:browser -- recipe-streaming`
checks this against real data.

## Cross-machine recipe finder

The `page=finder` route stores exact ingredient IDs in repeated `input` and `output` parameters.
Navigation preserves the active release and supports refresh, browser history, and shared searches.
The picker reuses `CatalogPane` and its exact variant selector; items and fluids have the same selection flow.

`DatasetRepository.findRecipes` hydrates selected details, chooses the candidate with the fewest
indexed recipe shards, and delegates loading/group hydration to `recipesFor`. The pure
`matchesRecipeConstraints` checks every selected identity on its respective side, including accepted
ingredient alternatives. Extra slots and quantities do not constrain matching. No constraints means
no recipe downloads; unavailable or recipe-less constraints return no matches. The finder covers
ordinary recipe records across all recipe types; NEI special views keep their existing separate workflows.
Results stream into bounded pages of 20 cards, with an optional machine filter.

The feature state cancels superseded queries and suppresses stale progress. A completed candidate set
can answer stricter constraints synchronously in memory; removing a constraint reloads through the
normal shared/cache-aware facade when the previous candidate set cannot prove completeness.
No additional global index or dataset format change is required. `tests/browser/recipe-finder.mjs` compares
real-data subsets against the existing item browser export and checks navigation, variants, mobile
keyboard handling, cached refinement, and clearing a held network request.

## Recipe chain graph

`RecipeChain.svelte` is the finder chain-mode view. `recipeChainState.svelte.ts` owns the worker,
index lifetime, cancellation, and lazy resolution of proof recipes. `recipeChain.ts` provides a
UI-independent incidence graph and bounded reachability solver; `recipeChain.worker.ts` decompresses,
validates, constructs, and searches it off the main thread. `DatasetRepository.chainIndex` verifies the
projection against its exact source manifest and caches compressed bytes in the dataset runtime store.
`chainRecipes` resolves returned shard/record references through the normal validation/materialization path.

The optional index is generated from complete, verified published recipe/group records by
`tools/build-chain-index.ts`, independently of immutable pack layout. Normal browsing never fetches it.
Accepted alternatives are directional input matches, not free conversions between member items. Strict
search reconstructs all ingredient dependencies; extra-ingredient search lists unprovided co-inputs.
Read [recipe-chain.md](recipe-chain.md) for semantics, limits, generation, and release coverage.

Extra-ingredient chain traversal lives in `recipeChainExtras.ts`: bounded multi-history search,
borrowed-input provenance, procedure-scoped counterfactual checks, optimistic reverse pruning,
and best-first sibling-branch planning.
The strict solver remains an all-input dependency traversal and enumerates alternative proofs by
excluding prior steps. Both return a bounded set of alternatives; feature state lazily resolves a
selected alternative and guards it against stale requests. Wide-screen routes own horizontal overflow.

Chain enumeration requests carry `routeLimit` (initial 10, then 25/50). History and work budgets widen
with the request; equivalent intermediate histories can reach the requested route count. Strict
proof enumeration explores combinations of exclusions. Feature state merges route references and
loaded cards during expansion, preserves selection, and supports cancel without losing results.
All expanded searches reuse the worker graph and continue to apply the same provenance filters.
