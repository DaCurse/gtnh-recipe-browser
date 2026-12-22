# Exporting a GTNH dataset

One command turns an official GTNH release into a checked, staged dataset:

```sh
npm run export -- 2.9.3
```

It downloads the client, runs it without a visible window, reads the game's data, builds the browser pack and the
questbook, checks them, stages the pack under `public/data` and compares its pages with the game's. It doesn't change the public version index unless you
pass `--activate`. Nobody has to watch it, choose files or fix output by hand.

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
art is needed. Run `npm run test:quest-links -- <app-url> <playwright-module>`
to check item quest tabs, vending requirements, shared mouse/touch previews,
Shift-only NBT, native OR placement and compact quest links.

The builder rejects missing inventory entries and canonical IDs absent from the
selected recipe dataset. Native wildcard alternatives and ore-group members use
the existing item renderer. Unavailable references carry a tooltip note; an empty
ore dictionary can show its valid configured base item without offering that
empty group as a chooser. See
[links between quests and items](quest-item-navigation.md).

## Preview and release

`npm run dev:staged` serves the app as if every staged dataset were already public, with its questbook. `npm run staging`
does the same with a production build, which is what visitors will get. Both use `http://localhost:5192` and leave the
version index alone. Compare a new dataset with NEI as described in [`nei-tab-checklist.md`](nei-tab-checklist.md).

To check the production build on a phone, forward the port through an HTTPS tunnel. The service worker and offline
downloads need HTTPS. Neither command reports analytics.

To make the staged dataset the public one for its version:

```sh
npm run export -- <version> --activate
```

Nothing is exported again when the inputs are unchanged. The command writes the questbook to `public/quests`, adds the
dataset to `versions-v7.json`. A new latest version also raises the rollout epoch, which moves returning users to it
once, and puts a dot on the version button. Run `npm run quality`, commit and push. After the deployment, fetch every asset from the public site:

```sh
npm run smoke:deploy -- \
  https://dacurse.github.io/gtnh-recipe-browser/ \
  --manifest data/<dataset-id>/pack-manifest.json \
  --all-assets \
  --require-special
```

Staging and activation garbage-collect global SHA objects not referenced by
any published format-7 manifest or registered companion, so replaced or abandoned builds do not remain
in the deployed object pool.

The publisher generates and verifies the manifest-bound Recipe Finder chain
index before staging/activating a dataset. Existing matching, verified graph
assets are reused; changing a recipe manifest rebuilds its graph. Activation
prunes graph entries and files for retired datasets. `npm run build:chain-index`
can also rebuild/repair the indexes for every currently published version.
The quality suite checks that every published dataset has a matching graph.
