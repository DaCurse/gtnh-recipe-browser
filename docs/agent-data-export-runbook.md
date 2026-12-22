# Agent runbook: GTNH dataset exports

Run `npm run export -- <version>` and wait for it to finish. [`exporting-current-data.md`](exporting-current-data.md)
describes the command. Then continue with the staged dataset.

## Rules for agents

- Don't start, watch or close a game client yourself. The command owns it, detects a hang within four minutes,
  retries once and ends the client if the command itself is stopped.
- Don't edit files in `.export-work/runs`, and don't correct a generated pack by hand. Fix the exporter, a patch or a
  projection script and run the command again. It repeats only what that change affects.
- Don't raise a limit to get past a failure. `report.json` names the failed step and the missing data.
- Pass `--accept-losses` only after you confirmed in the game's own files that the release removed those recipes, and
  say so in the commit message.
- When the `browser` step fails, `logs/browser.log` names each page and what it lacks. Look at its picture in
  `browser/`, fix the app or the capture, and check again with `npm run export:check -- <version> '<tab>'`.
- When the export says that NEI tabs need a comparison with the game, compare each of them as described in
  [`nei-tab-checklist.md`](nei-tab-checklist.md#looking-at-each-page). Don't use `--save` for a tab you haven't looked at.
- Only one export runs at a time. A second one is refused.

## Invariants

- Keep `gtnh@ShadowTheAge/` and `nesql-exporter@ShadowTheAge/` read-only.
- Use a fresh disposable workspace below `.export-work/`; never touch a player installation.
- Keep raw NESQL output private and never weaken archive, schema, hash, determinism, sprite, or size validation.
- Add a new immutable fixture only for a genuinely new upstream data shape.
- A format-7 shared layout is persistent metadata, not a disposable optimization. Every published prefix is
  append-only: an existing prefix keeps its meaning and may gain descendants, but prefixes are never merged,
  reassigned, or rebuilt from scratch for a later dataset.
- A complete record that exceeds the target cap is allowed only as a marked `oversizedSingleton`. If the oversized
  value is a secondary index, split that index into its own record family; do not change the trie to accommodate it.
- Run `npm run quality` before committing a release.

## Game export

`tools/data-export/client.ts` runs the client. The Java side lives in `overlay/` and `patches/`, applied to a disposable
copy of the exporter:

- `ExportAutomationController` creates the world, waits for NEI, runs the exporter and exits.
- `ExportProgress` writes a heartbeat every two seconds with the current step. It ends the client after four minutes
  without progress and saves the stack of every thread. It also ends the client when the export command is gone.
- `BrowserTableStore` replaces the exporter's SQL database. It keeps rows in memory and writes the same table script.
- `BrowserIconWriter` compresses icons on other threads and writes them straight to the archive.
- `BrowserNeiRegistryCapture` reads every NEI handler. Each handler is isolated: a failure is recorded as a problem.
  A handler that hangs is skipped for lookups on the retry.
- `BrowserNeiTabReference` and `BrowserNeiPageImages` record what NEI shows, for comparison with the browser.
- `BrowserNeiHandlerArt` draws the empty pages with the Shadow UI textures, for `npm run ui:nei-art`.
- `RecipeOutputIndex` and `AspectRecipeScanMixin` hand Thaumcraft only the crafting recipes that make the item it asks
  about. Without them it reads every recipe of the pack once per item, which takes over two minutes.
- `client-options.ts` turns off everything in the client that could wait, ask or run in the background, such as
  Applied Energistics' item list export.

Three things in the game depend on timing. The export settles each of them, so don't work around them later:

- NEI loads its plugins in parallel, so handlers of equal priority come in a different order at each launch.
  `settleOrder` sorts them by plugin before anything is recorded: handlers without a plugin first, then by plugin class.
- Applied Energistics scans for facades once, and an interrupted scan leaves a short list. `rebuildFacades` repeats
  the scan and fails the export when it finds none.
- Thaumcraft sends the player's research after the world opens. `researchArrived` waits until it is complete and stable.

The special adapters create items before the exporter's plugins listen for them. `early-items.patch` replays those items
to the plugins, so they get aspects like the rest.

An item's ID contains a hash of its NBT text, and the game prints equal NBT in different key orders. `ItemNbt.java`
gives every equal stack one spelling: the first one met. Use `ItemNbt.text(stack)` wherever NBT becomes part of an
identity, never `getTagCompound().toString()`. The export fails if an item still comes out twice. Links to the other
spelling keep working through `src/lib/generated/item-spellings.json`. If an update of the exporter
changes item IDs again, add the new pairs with `npm run build:item-spellings -- <old data.bin> <new data.bin>`, using the
`processed/data.bin` of both runs.

Special records come in the order NEI shows their pages. `follow_native_order` in `nei_registry.py` matches them by the
goods on each page and prints the records that have no page.

For GregTech ore pages, the source of truth is the embedded GTNEIOrePlugin in
GT5-Unofficial, not an old standalone checkout. Its four-layer vein model,
small-ore/drop model, dimension-display item mapping, and normalized
per-dimension vein probabilities are documented in
[`gtneioreplugin-integration.md`](gtneioreplugin-integration.md).
The corresponding icon and slot-layout anchors for world-generation loot,
VendingMachine, CropsNH, LootBags, and Meteor Rituals are kept in
[`nei-special-integrations.md`](nei-special-integrations.md).

The special adapter must emit crop output/mutation/breeding, GT vein/small-ore/processing, meteor ritual, loot-bag,
vending-trade, and worldgen-loot records. It runs before normal plugin processing so referenced goods, fluids, ore
dictionaries, tooltips, and service icons enter the existing factories. Missing categories, duplicate IDs, unknown
references, unresolved service icons, or version mismatches are fatal.

The exporter writes a sorted `browser-nei-special.json` beside the NESQL database. Its records contain pinned source
versions, stable lookup IDs, search text, category payloads, and canonical browser goods IDs. The processor must
retain every referenced goods ID and must reject a missing sidecar; there is no reduced/legacy export mode.

## Quest items and machines

`RuntimeQuestItems` resolves every item, fluid, icon and decoration in the client's quest files with BetterQuesting's
own decoder. References that the game can't resolve stay in `browser-quest-items.json` as unavailable. Don't replace
them with guessed metadata, scraped icons or hand-made art. References to deleted quests are logged, and only those
prerequisites and chapter positions are left out.

The processor's `singleblocks` list has one machine per tier, for display. `machine-crafters.json` holds the full list.
See [`machine-crafters.md`](machine-crafters.md).

## Shared layout and reuse

The command builds the layout from the datasets in `public/data`, extends it with the new records and checks it against
each of them. Never-activated previews of the same version don't take part, because the new dataset replaces them. Pages
are reused from this version's active dataset and the release before it. If that earlier release has a staged dataset,
it is used instead of the active one, so when both releases change, export the older one first.

See [`architecture.md`](architecture.md) for the persistent-layout invariants. Numeric NEI indexes and tooltip changes
are not changes to item identity.

Shells read `public/versions-v7.json` and accept only format 7. Keep the worker takeover hook and the semantic-version
migration, so visitors who return with older data still reach the current format.

Run `npm run analyze:storage -- <older-pack> <newer-pack>` for bootstrap physical bytes/pages, detail
fan-out, unique storage including manifests, incremental installation bytes, and object counts.
Compare these measures against the previous release to catch regressions.
Profile cold/warm loads on a mobile-sized viewport and verify no lazy pages before selection and no
dataset-asset network requests on warm reload. Warm reload must read each bootstrap page at most once.

## Release gate

Staging is as far as an agent goes on its own. Activating a dataset and pushing to `master` publish it, so ask first.
Then follow "Preview and release" in [`exporting-current-data.md`](exporting-current-data.md#preview-and-release).

Staging publishes the manifest under `public/data/<dataset-id>/` and copies each immutable object once into
`public/assets/sha256/`. An existing object is accepted only when its bytes match the requested SHA. The version index
keeps one revision per GTNH version and retains the 2.8.0 benchmark. Staging replaces previews of the same version that
were never public, and removes objects that no published manifest or registered companion uses. Don't call a revision
released until `smoke:deploy` succeeds on the deployed site.
