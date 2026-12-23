# Exporting a GTNH dataset

One command turns an official GTNH release into a checked, staged dataset:

```sh
npm run export -- 2.9.3
```

It downloads the client, runs it without a visible window, reads the game's data, builds the browser pack and the
questbook, checks them, stages the pack under `public/data` and compares its pages with the game's. It doesn't change
the public version index unless you pass `--activate`. Nobody has to watch it, choose files or fix output by hand.

On a 4-core-plus-8 laptop with 16 GB of memory a full run takes about 16 minutes, 9 of them in the game. A change to
the NEI projection scripts or the pack builder needs no new game run.

If a run fails, fix the cause and run the same command again. Finished steps are reused while their inputs and outputs
are unchanged, so it continues from the step that failed.

| Step        | Repeats when                                                         |
| ----------- | -------------------------------------------------------------------- |
| `game`      | The client archive, exporter code or game arguments change           |
| `sidecar`   | The game output or the NEI projection scripts change                 |
| `processor` | The tables, icons, retained goods or processor patches change        |
| `pack`      | Any earlier output, the pack builder or the published lineage change |
| `stage`     | The pack changes                                                     |
| `questbook` | The game output, the dataset or the questbook builder changes        |
| `browser`   | Every run                                                            |

Run `npm run export -- --help` for the options. A normal export needs none of them.
`--keep-game` builds from the last game run after the exporter changed, when only the later steps have something new.

## Rules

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
- Keep `gtnh@ShadowTheAge/` and `nesql-exporter@ShadowTheAge/` read-only, and never touch a player installation.
- Keep raw exporter output private, and never weaken the archive, schema, hash, determinism, sprite or size checks.
- Add a new fixture only for a genuinely new upstream data shape.
- Activating a dataset and pushing to `master` publish it, so agents ask first.

## Requirements

- JDK 21, the .NET 8 SDK, Python 3.10 or newer, and Git. On Windows, Git also supplies `bash`, `patch` and `unzip`.
  The command finds them in their normal places and says what is missing. `PATH` doesn't need editing. A private
  .NET SDK can live in `.export-work/toolchains/dotnet`.
- The two submodules: `git submodule update --init --recursive`.
- Chrome, Edge or Playwright's Chromium for the last step.
- 8 GB of free disk space and at least 3 GB of free memory. The client uses up to 6 GB.

Linux needs `xvfb-run` for the client. Windows starts the client on a private desktop, so no window appears.

## Output

Everything is in `.export-work/runs/<version>/`, which Git ignores:

- `report.json`: result, failed step, problems, lost data and the duration of every step
- `logs/`: the command, client, processor and staging logs
- `export/`: the raw game data
- `browser/`: every checked page next to the game's picture of it
- `processed/`, `sidecar/`, `pack/` and `questbook/`: results of the later steps

`report.json` lists every problem the game reported, such as an NEI handler that threw an exception. One broken handler
doesn't stop the export. Its page is missing, the problem is listed, and the checks below decide whether that matters.

## Checks

A dataset is staged only when all of these pass:

- Every quest stack was resolved or marked unavailable by the game, and every resolved one is in the dataset.
- No NEI tab is blank, empty or merged with another one. `tools/data-export/nei-empty-tabs.json` lists the tabs that
  have no pages in the game either.
- Every item has its own icon, and tooltips kept their lines and colors.
- Item, recipe and tool counts are plausible.
- No recipe type or NEI page has lost records since the last recorded export, or since the public dataset when there is
  no record. The counts live in `tools/data-export/summaries/`. The same release may differ by 1%, a new release by
  25%. Look at the listed losses before using `--accept-losses`.
- `verify-pack` accepts the hashes, layout, references and 100 sprites.
- After a change to the pack builder, two builds of the same input are identical.

## New releases

A version that isn't in `tools/data-export/releases.json` is looked up on the official download server. The command
records its archive's size and SHA-256 there; commit that change. Later runs reject an archive that differs.

The exporter is compiled against the mods in that release's own archive. Every mod class and member it uses is
checked before the client starts, so an incompatible mod update fails within two minutes and is named in the error.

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

Tooltips show an item's number like the game does with F3+H on, with metadata only where it tells items apart. The
`worn-items` step lists the item types whose metadata is wear in `src/lib/generated/worn-items.json`.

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

## Questbook

The export reads both quest formats and keeps them as one folder of quest files, with their artwork, in
`export/betterquesting`. The `questbook` step builds the quest dataset and its item links from that folder and the
staged recipe pack. The result stays in the run directory, where the preview server finds it. The site has one
questbook per release, tied to the public dataset, so `public/quests` only changes with `--activate`.

The builder verifies the processed database and atlas against the recipe
manifest's source hashes before using raw NBT for semantic navigation and exact
quest tooltips. Published recipe shards deliberately omit most raw NBT for size.
The shared resolver and its source-backed family defaults live in
`src/lib/items/itemNavigation.ts`; mappings are rebuilt from export data, not maintained
as individual item aliases.

The same build generates the item-to-quest companion: shared quest preview
metadata plus 16 lazy relation buckets, bound to the exact recipe dataset.
Recipes link to reward and choice-reward quests; usages link to matching task
requirements. Matching follows each task's native NBT mode (ignored, partial,
or exact), with full typed source stacks retained during generation. Runtime
item tabs and vending requirements use these previews without downloading the
full questbook; opening a quest downloads the separately cached full pack.
Generated links and pack files no longer referenced by the quest indexes are
pruned by the builder.

Build each supported version from its pinned modpack tag. The existing 2.8.0
recipe pack can be used without a native export report. Its questbook reuses
the original catalogue icons and records unresolved stacks in the versioned audit.

Navigation button PNGs are cropped from the verified recipe sprites during this
build, with source IDs, sheet hashes and output hashes recorded in
`assets/source/navigation-icons/provenance.json`. No manually substituted item
art is needed. `npm run test:browser -- quest-links questbook` checks the result in the app.

The builder rejects missing inventory entries and canonical IDs absent from the
selected recipe dataset. Native wildcard alternatives and ore-group members use
the existing item renderer. Unavailable references carry a tooltip note; an empty
ore dictionary can show its valid configured base item without offering that
empty group as a chooser. See
[links between quests and items](quest-item-navigation.md).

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

The layout is permanent. Every published prefix keeps its meaning and may gain descendants, but prefixes are never
merged, reassigned or rebuilt for a later dataset. A record above the target size is allowed only as a marked
`oversizedSingleton`; if it is a secondary index, split that index into its own record family instead. See
[`architecture.md`](architecture.md). Numeric NEI indexes and tooltip changes are not changes to item identity.

Shells read `public/versions-v7.json` and accept only format 7. Keep the worker takeover hook and the semantic-version
migration, so visitors who return with older data still reach the current format.

Run `npm run analyze:storage -- <older-pack> <newer-pack>` for bootstrap physical bytes/pages, detail
fan-out, unique storage including manifests, incremental installation bytes, and object counts.
Compare these measures against the previous release to catch regressions.
Profile cold/warm loads on a mobile-sized viewport and verify no lazy pages before selection and no
dataset-asset network requests on warm reload. Warm reload must read each bootstrap page at most once.

## Preview and release

`npm run dev:staged` serves the app as if every staged dataset were already public, with its questbook. `npm run staging`
does the same with a production build, which is what visitors will get. Both use `http://localhost:5192` and leave the
version index alone. Compare a new dataset with NEI as described in [`nei-tab-checklist.md`](nei-tab-checklist.md).

Add `-- --lan` to open it from a phone on the same network. The service worker and offline downloads need HTTPS, so
check those through an HTTPS tunnel. Neither command reports analytics.

To make the staged dataset the public one for its version:

```sh
npm run export -- <version> --activate
```

Nothing is exported again when the inputs are unchanged. The command writes the questbook to `public/quests` and adds
the dataset to `versions-v7.json`, which keeps one revision per GTNH version. A new latest version also raises the
rollout epoch, which moves returning users to it once, and puts a dot on the version button. Run `npm run quality`,
commit and push. A dataset is released once every asset loads from the public site:

```sh
npm run smoke:deploy -- \
  https://dacurse.github.io/gtnh-recipe-browser/ \
  --manifest data/<dataset-id>/pack-manifest.json \
  --all-assets \
  --require-special
```

Staging copies each immutable object once into `public/assets/sha256/` and removes the objects that no manifest or
registered companion uses, including those of older previews of the same version.

Both steps also build and verify the Recipe Finder's index for the dataset. `npm run build:chain-index` rebuilds the
indexes of every published version.
