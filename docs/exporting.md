# Exporting a GTNH dataset

The site has its own export pipeline, built on ShadowTheAge's
[NESQL exporter](https://github.com/ShadowTheAge/nesql-exporter) and
[GTNH calculator](https://github.com/ShadowTheAge/gtnh). On top of them it adds:

- An unattended run, from downloading the client to a checked dataset
- Every NEI tab with its layout, order and icons, plus ore processing diagrams
- Quests with their items and [mobs](mobs.md), and the complete list of machines for each recipe type
- The tools and large item families that the calculator leaves out
- Faster exporting, with tables kept in memory and icons compressed in parallel

## Quick start

One command turns an official GTNH release into a checked dataset:

```sh
npm run export -- 2.9.3
```

It downloads the client, runs it without a window, reads the game's data, builds the dataset and questbook, and compares
the pages with the game's. `--activate` makes the result public.

- **Time:** about 21 minutes, 10 of them in the game. The first run after an exporter change compiles it, which takes a minute more.
- **If it fails:** fix the cause and run the same command again. It continues at the step that failed.
- **Options:** `npm run export -- --help`.

## Rules

- Don't start, watch or close the game yourself. The command does, retries once if it hangs, and closes it when stopped.
- Don't edit `.export-work/runs` or a generated dataset. Fix the exporter, a patch or a script and run it again.
- Commit only data that this command made, so every checkout's data can be exported again. 2.8.0 is older than the
  command and stays as it is.
- Don't raise a limit to get past a failure. `report.json` names the step and the missing data.
- Use `--accept-losses` only after the game's own files confirm that the recipes are gone, and say so in the commit.
- Run one export at a time. A second one is refused.
- Never change `gtnh@ShadowTheAge/`, `nesql-exporter@ShadowTheAge/` or a player's installation.
- Keep raw exporter output private. Never weaken the archive, format, hash, repeatability, icon or size checks.
- Add a test fixture only for a new shape of upstream data.
- `--activate` and a push to `master` make a dataset public, so agents ask first.

## Requirements

- JDK 21, the .NET 8 SDK, Python 3.10 or newer, and Git. The command finds them in their usual places and names what is
  missing. A private .NET SDK can be in `.export-work/toolchains/dotnet`.
- The submodules: `git submodule update --init --recursive`
- Chrome, Edge or Playwright's Chromium
- 8 GB of free disk space and 3 GB of free memory. The game uses up to 6 GB.
- On Linux, `xvfb-run`. On Windows, Git also supplies `bash`, `patch` and `unzip`, and the game runs on a hidden
  desktop.

## Steps

A step runs again only when something it depends on changed.

| Step              | What it does                                                                           | Runs again when this changes                             |
| ----------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `game`            | Runs the game and writes its data                                                      | The client archive, exporter code, game arguments        |
| `multiblocks`     | Records the [multiblocks](multiblocks.md#exporting), in the `game` run if both are due | The same as `game`, `pictures.json`                      |
| `multiblock-pack` | Packs the recording and compares every setting with it                                 | The recording, `tools/multiblocks/`                      |
| `mobs`            | Packs the [mobs](mobs.md) of quests and Mob Info                                       | The recording, `tools/mobs/`                             |
| `sidecar`         | Turns captured NEI pages into records                                                  | The game output, the NEI scripts                         |
| `processor`       | Runs the upstream processor                                                            | The tables, icons, kept goods, processor patches         |
| `worn-items`      | Lists items whose metadata is wear                                                     | The game output                                          |
| `pack`            | Builds the dataset                                                                     | Anything above, the pack builder, the published datasets |
| `stage`           | Adds the dataset to the [store](dataset-store.md) and checks it there                  | The dataset                                              |
| `questbook`       | Builds the quests and their item links                                                 | The game output, the dataset, the questbook builder      |
| `browser`         | Compares the pages with the game                                                       | Always runs                                              |

`--keep-game` uses the last game runs although the exporter changed. Use it when only later steps have something new.
With `--fresh multiblocks` it records only the multiblocks again.

## Results

Everything is in `.export-work/runs/<version>/`, which Git ignores:

| Path                                            | Holds                                                   |
| ----------------------------------------------- | ------------------------------------------------------- |
| `report.json`                                   | Result, failed step, problems, lost data, time per step |
| `logs/`                                         | Logs of the command, game, processor and staging        |
| `export/`, `multiblocks/`                       | Raw game data                                           |
| `browser/`                                      | Every checked page next to the game's picture           |
| `processed/`, `sidecar/`, `pack/`, `questbook/` | Results of the later steps                              |

The export continues past a broken NEI handler. `report.json` lists the missing page, and the checks decide whether it
matters.

When a mod can't give an item's name or tooltip, the item gets what the game shows: a red "Unnamed" for the name, and
the lines from before the error. `report.json` lists one problem for all items that failed in the same way.

## Checks

A dataset is staged only when:

- Every quest item was resolved, or marked unavailable by the game, and is in the dataset.
- No NEI tab is blank, empty or merged with another. `nei-empty-tabs.json` lists tabs that are empty in the game too.
- Every item has its own icon, and tooltips kept their lines and colors, without marks that a mod left in them.
- No text contains a mod's error report.
- The export says which items are blocks, and names some of its own items.
- The numbers of items, recipes and tools are plausible.
- The dataset has every controller that a multiblock tab shows. The export keeps the other items they show too, and lists
  missing ones as problems.
- Nine of ten mobs of quests, and as many of Mob Info, have a model. The others are listed as problems.
- Multiblocks differ from the game only as `tools/multiblocks/known-differences.json` says, with a reason for each.
- No recipe type or NEI page lost records, and no multiblocks or mobs are missing, since the last export in `tools/data-export/summaries/`, or since the public
  dataset if there is none. The same release may differ by 1%, a new one by 25%.
- `verify-pack` accepts the hashes, layout, references and 100 icons.
- After a change to the pack builder, two builds of the same input are identical.

**When the `browser` step fails,** `logs/browser.log` names each page and what it lacks. Look at its picture, fix the
app or the capture, and check again with `npm run export:check -- <version> '<tab>'`.

**When tabs need a comparison,** follow [Comparing tabs with NEI](nei-tab-checklist.md#looking-at-each-page).

## Preview and release

1. Look at the staged dataset. Both commands use `http://localhost:5192`, leave the version index alone and report no
   analytics.
   - `npm run dev:staged` treats every staged dataset as public.
   - `npm run staging` does the same with a production build, which is what visitors get.
   - Add `-- --lan` to open it on a phone. Offline use and downloads need HTTPS, for example a tunnel.
2. Make it the public dataset of its version: `npm run export -- <version> --activate`.
3. Run `npm run quality`, commit and push.
4. When it is deployed, check that every file loads:

   ```sh
   npm run smoke:deploy -- https://dacurse.github.io/gtnh-recipe-browser/ \
     --dataset store/<dataset-id>.<hash>.json --all-assets --require-special
   ```

`--activate` does this:

- Writes the questbook to `public/quests` and the dataset to `versions-v8.json`, with one dataset per version.
- For a new latest version, moves returning visitors to it once and puts a dot on the version button.
- Removes the version's old dataset and files that nothing uses.
- Reads the colors of all icons for the color search.

**When two releases change, export and activate the older one first.** A version is stored as what changed since those
added before it.

## A new release

- An unknown version is looked up on the official download server. Its size and SHA-256 go into
  `tools/data-export/releases.json`. Commit that. Later runs refuse a different archive.
- The exporter is compiled against the release's own mods, and every mod class and member it uses is checked before the
  game starts. An incompatible mod fails within two minutes and is named.

## How the game is read

`tools/data-export/client.ts` runs the game. Our Java code is in `overlay/` and `patches/`, applied to a throwaway copy
of the exporter.

| File                                                                                | Job                                                                                                                                                                          |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ExportAutomationController`                                                        | Creates the world, waits for NEI, exports, exits                                                                                                                             |
| `ExportProgress`                                                                    | Reports every two seconds. After four minutes without progress it saves all thread stacks and ends the game. Also ends it when the command is gone                           |
| `BrowserTableStore`                                                                 | Keeps the tables in memory instead of a SQL database, and writes the same script                                                                                             |
| `BrowserIconReader`, `BrowserIconWriter`, `PngWriter`                               | Read drawn icons back in batches and compress them on other threads                                                                                                          |
| `IconMoment`                                                                        | Draws every icon at the same [moment](#icons) and with NEI's settings                                                                                                        |
| `StillClock`, `StillAgent`                                                          | Stop the time and repeat the random numbers that the game and its mods ask for. No key counts as pressed                                                                     |
| `RuntimeSpecialAdapter`                                                             | Reads crops, ores, meteors, loot, trades and other special data                                                                                                              |
| `BrowserNeiRegistryCapture`                                                         | Reads every NEI handler on its own. A failure is listed as a problem. A handler that hangs isn't asked for lookups on the retry                                              |
| `BrowserMultiblockCapture`, `CandidateTooltips`, `FailedSearches`                   | Record [multiblocks](multiblocks.md#exporting). What the game answered once is asked again only now and then, to compare                                                     |
| `SpecialModels`, `ModelPartMixin`, `ModelFileMixin`                                 | Record what special renderers draw, for blocks that have nothing else                                                                                                        |
| `BrowserMobCapture`, `MobRecording`, `DrawTap`                                      | Record the [mobs](mobs.md#exporting) of quests and Mob Info as the graphics card gets them                                                                                   |
| `BrowserOreDiagramExporter`                                                         | Reads diagrams and the items that open them                                                                                                                                  |
| `BrowserNeiTabReference`, `BrowserNeiPageImages`                                    | Record what NEI shows, for the comparison                                                                                                                                    |
| `BrowserNeiHandlerArt`                                                              | Draws empty pages with Shadow UI, for `npm run ui:nei-art`                                                                                                                   |
| `ItemTooltip`                                                                       | Reads tooltips. Adds the enchantments of enchanted books, which Chromatic Tooltips draws itself, and removes that mod's marks (`§z<number>§Z`) and GuideNH's occasional hint |
| `LetterWidths`, `OwnFontMixin`                                                      | Give new font renderers the widths of the letters, which Angelica then uses to measure all text                                                                              |
| `RecipeOutputIndex`, `AspectRecipeScanMixin`                                        | Save Thaumcraft from reading every recipe for every item, which takes two minutes                                                                                            |
| `OreBlockOrderMixin`, `AnvilOrderMixin`, `PreviewItemSourceMixin`, `AnyFlowerMixin` | Give multiblocks the same blocks and lists in every run                                                                                                                      |
| `ItemOrderMixin`, `MaterialOrderMixin`                                              | Register items in the same order in every run, so their numbers stay                                                                                                         |
| `UpgradeOrderMixin`                                                                 | Gives the machines in the tooltips of upgrade cards the same order in every run                                                                                              |
| `ColorfulUpgradeMixin`                                                              | Gives a Computronics upgrade one color, which it takes from the item's address                                                                                               |
| `HandlerTimeMixin`                                                                  | Starts the moving slots of NEI pages at their first item                                                                                                                     |
| `LoreLineMixin`, `ChangingNameMixin`, `PrimalCharmMixin`                            | Settle names and lines that the game picks at random                                                                                                                         |
| `PyrolusiumLeafMixin`, `UnstableTextureMixin`                                       | Settle pictures that the game picks at random                                                                                                                                |
| `TextureSetOrderMixin`                                                              | Gives GT++ alloys the same textures in every run                                                                                                                             |
| `ChestHolidayMixin`                                                                 | Draws chests as chests from 24 to 26 December, when the game shows presents                                                                                                  |
| `MobSoulMixin`                                                                      | Shows the front of the mobs in Draconic mob souls                                                                                                                            |
| `ThermalPaddingMixin`                                                               | Draws thermal armor at its brightest instead of partly faded out                                                                                                             |
| `client-options.ts`                                                                 | Turns off what could wait, ask or run in the background, such as AE2's item list                                                                                             |

### Timing

Three things in the game depend on timing. The export settles them:

- **Order of tabs.** NEI loads plugins in parallel, so handlers of equal priority change places. `settleOrder` sorts
  them: those without a plugin first, then by plugin class.
- **Facades.** Applied Energistics looks for them once, and an interrupted search leaves a short list. `rebuildFacades`
  repeats it and fails if there are none.
- **Research.** Thaumcraft sends it after the world opens. `researchArrived` waits until it is complete.

The special adapters also create items before the exporter's plugins listen. `early-items.patch` tells the plugins
afterwards, so those items get aspects too.

### Icons

Two exports of a release draw the same pictures:

- **Moment.** Moving items are drawn four ticks into their animation, when nearly all of them are easy to recognize.
  The clock, the world, the tick counts of mods and random numbers all stand still there. Moving textures show their
  first picture, except for nanites, which start as a cloud of specks.
- **Settings.** `IconMoment.enter` sets what NEI's item panel sets before each icon. Without it, glass, frames and
  spawners showed the backs of their far sides whenever the game had left them on.
- **A mod with its own tick count or random numbers** needs a line in `IconMoment`. An export fails if one of the listed
  ones is gone while the pack has the mod.

Tooltips and NEI's handlers are read with the same stopped clock, because some change with the time or pick a line at
random. In the world it stays noon. What a mod picks at random while the game starts needs a mixin.

### Item identity

- An item's ID contains a hash of its NBT text, and the game prints equal NBT in different orders. `ItemNbt.java` gives
  equal items the first spelling it met. **Always use `ItemNbt.text(stack)` for identity**, never
  `getTagCompound().toString()`. The export fails if an item still comes out twice.
- The multiblock preview marks its items with a Java object's address. `ItemNbt` writes the ID of the controller
  instead.
- Old links keep working through `src/lib/generated/item-spellings.json`. If an exporter update changes IDs again, run
  `npm run build:item-spellings -- <old data.bin> <new data.bin>` with the `processed/data.bin` of both runs.

### Item numbers

Tooltips show the number that the game shows with F3+H. It includes metadata only where metadata tells items apart.

- The game's own answer is recorded as `itemSubtypes` and published with the [order of items](search.md#order-of-items).
- Datasets from before that use a guess (`itemSubtypes.ts`), with `src/lib/generated/worn-items.json` for items whose
  metadata is wear. Both can go once every public dataset has the record.
- `itemBlocks` lists the item types that have a block in the same way. They are published as ranges of numbers.

### Items that NEI hides

NEI's item panel leaves out most stone and planet variants of ores, but the game still opens diagrams for them. The
diagram export therefore also asks about everything in the ore dictionary.

### Special records

- They run before the normal plugins, so their goods, fluids, ore dictionaries, tooltips and icons are exported too.
- They are written, sorted, to `browser-nei-special.json`, with source versions, lookup IDs, search text and goods IDs.
  The processor must keep every item named there.
- These are fatal: a missing file or category, duplicate IDs, unknown references, unresolved icons, wrong versions.
- Records follow the order of NEI's pages. `follow_native_order` in `nei_registry.py` matches them by the goods on each
  page and prints the ones without a page.

Where each mod defines its pages: [GregTech ores](gtneioreplugin-integration.md),
[other tabs](nei-special-integrations.md).

## Questbook

- The export reads both quest formats into one folder, `export/betterquesting`, with their art.
- The `questbook` step builds the quests and their item links from it and the staged dataset. It first checks the
  processed files against the dataset's source hashes.
- The site has one questbook per release, tied to the public dataset. `public/quests` changes only with `--activate`.
- `RuntimeQuestItems` resolves every item, fluid and icon with BetterQuesting's own decoder. What the game can't resolve
  stays unavailable, with a note in its tooltip. Don't replace it with guesses, other icons or hand-made art.
- An empty ore dictionary shows its configured base item.
- Deleted quests are logged, and only their requirements and positions are left out.
- The build fails if an item is missing from the inventory or the dataset.
- Files that no quest index uses any more are removed.
- Navigation button icons are cropped from the dataset's own icons. `assets/source/navigation-icons/provenance.json`
  records where they came from.
- 2.8.0 predates the native export report. It reuses the original icons and lists unresolved items in its audit.

How quests link to items: [Links between quests and items](quest-item-navigation.md). Check the result with
`npm run test:browser -- quest-links questbook`.

## Machines

The processor lists one machine per tier. `machine-crafters.json` has the full list. See
[Machine crafters](machine-crafters.md).

## Layout and size

- The layout is built from every version in `public/store`, extended with the new records and checked against each of
  them. Older previews of the same version are skipped, because the new dataset replaces them.
- Published prefixes are permanent. The rules are in [Partitions](architecture.md#partitions).
- Keep the worker takeover hook and the version migration, so visitors with old data still reach the current format.

Test on a phone-sized window: nothing lazy loads before a selection, and a warm reload loads no dataset files and reads each
startup page at most once.
