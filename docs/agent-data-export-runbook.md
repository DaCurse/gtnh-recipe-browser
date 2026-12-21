# Agent runbook: direct GTNH dataset exports

Use [`exporting-current-data.md`](exporting-current-data.md) for the operator command. This file records the checks
that must remain true as new GTNH profiles are added.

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

## Profile and overlay

Each profile pins the official GTNH archive URL, size, SHA-256, and version. A future profile must be independently
verified before it is added; an existing profile must never be silently retargeted.

Use `--version 2.9.3` for the compressed BetterQuesting release. The direct
export expands `config/betterquesting/DefaultQuests.json.gz` under the
disposable work directory. Both the request inventory and the Java stack
resolver read that same projection. The archive and in-game quest source stay
unchanged. The official client has 3,798 quests, 46 chapters and 3,926
placements. Run `python tests/test_quest_archive.py` for the signed UUID,
ordering and overwrite checks.

Apply the exporter overlay and processor patches only to disposable copies. The supported direct-export profiles and their runtime mod pins live in [direct-export.ts](../tools/data-export/direct-export.ts).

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

## Automated client and processing checks

Questbook retention is part of the same automated export. Before launch, inventory
all typed item/fluid compounds in the prepared client's DefaultQuests files,
including rewards/choices, task requirements, icons and decorative stacks.
`RuntimeQuestItems` loads these with BetterQuesting's own NBT/stack decoder and
registers them through the normal special-overlay item/fluid/ore factories.
Metadata wildcards expand to populated NEI variants; unresolved native registry
references remain explicit unavailable records. Do not replace them with guessed
metadata, scraped icons, or hand-created assets.

Require `browser-quest-items.json` alongside the existing special sidecar. Verify
one resolution per requested source path, preserve every resolved goods ID through
the processor, and include request/report/retention hashes in provenance. The
quest pack importer can consume the same report and source request file to reuse
the game's exact canonical IDs (including NBT and wildcard resolutions).
The native exporter and quest pack importer log references to deleted quests and
omit only those dangling prerequisites and chapter placements.

Windows uses native x64 libraries, semicolon-separated classpaths and no Xvfb.
Run build preparation with JDK 21 and the .NET 8 SDK on PATH. Keep all client,
Gradle project and game saves inside the disposable export workspace. Linux/WSL
remains supported with the same inventory and validation rules.

`ExportAutomationController` creates a flat creative integrated world, waits for a populated NEI registry, grants the
static Thaumcraft research/aspects required by the export, clears warp, runs the exporter, validates the database,
image archive, and sidecar, then exits the JVM itself. Require distinct atomic launcher/controller/orchestrator
status files and an explicit controller `complete` phase.

Pass `--capture-nei-handlers` for the native recipe and GT material diagram
collectors. The same client retains their items and fluids and the orchestrator
hands the snapshot to the processor. See [the NEI checklist](nei-tab-checklist.md)
for the directional lookups and rendering checks.

The processor's format-v5 `singleblocks` array contains only one display
representative per tier. `export:process` also recovers the full catalyst list
from the original database, passes `machine-crafters.json` into both builds and
verification, and includes it in provenance and the immutable revision. Never
derive complete machine capabilities from those representatives alone; see
[`machine-crafters.md`](machine-crafters.md).

Processing must:

1. validate the combined tooltip schema and image-path audit;
2. apply the browser retention, named-ore, and special-retention patches to a disposable processor copy;
3. decode format-v5 output and enforce the item/recipe/tool/tooltip sanity thresholds;
4. build the format-7 pack twice and compare directory digests; it requires the persistent published shared layout
   and passes the same reuse list to both builds;
5. verify all asset hashes, special shards, shard limits, and sprite samples; and
6. write provenance containing source, patch, processed-data, and deterministic-pack hashes.

If processed files are complete but a later step fails, `--resume-processed true` may resume that exact workspace
after the cause is corrected. Never resume after changing a patch or against incomplete files.

## Shared format workflow

For a format-7 release, construct the initial layout from the union of the nearby datasets, or extend the last
published layout with `--existing-layout`:

```sh
npm run shared-layout -- \
  --data <older-processed-data.bin> --data <newer-processed-data.bin> \
  --special-data <older-browser-nei-special.json> \
  --special-data <newer-browser-nei-special.json> \
  --output .export-work/shared-layout.json
```

Pass that layout to processing with `--layout <layout.json>`, or to the pack builder with the same option. The
processor decodes the unchanged format-v5 source export and the builder emits the canonical format-7,
dataset-independent MessagePack payloads and full-SHA object names. The raw sidecar is
consumed as an input and is not published because its records are already present in the special shards. The verifier
checks manifest membership, the full object SHA, schema/kind, logical ID, the manifest's published prefix map,
recipe type or special category, sorted record IDs, reference counts, and the singleton marker; a payload does not
need to claim a dataset ID. The publisher compares that prefix map against every already-published format-7
manifest, so a release cannot accidentally rebuild or rebalance the persistent trie.

When processing a later export, pass prior local build directories and/or published dataset directories as a
comma-separated `--reuse-packs` list. Local build directories are read from `<pack>/assets/sha256`; published
directories are read from their manifest's physical page URLs in the global `public/assets/sha256` store. The same
resolved list is passed to both deterministic builds, and only complete record pages are reused:

```sh
npm run export:process -- \
  --session .export-work/2.9.1-direct/export-session.json \
  --work-dir .export-work/2.9.1-direct \
  --layout tools/pack-builder/layouts/2.9.0.json \
  --reuse-packs public/data/2.9.0-v7-ra1cc5062aef3
```

Do not include the output directory in its own reuse list. Reuse preserves page-level physical bytes while each
manifest remains a complete, independently selectable format-7 dataset; the logical prefix layout remains the
lineage contract and is still checked by the publisher.

The analysis command compares actual packs at record level and evaluates both persistent union hash-prefix and
record-aware CDC simulations:

```sh
npm run analyze:pack-reuse -- --left <older-pack> --right <newer-pack> \
  --json .export-work/pack-reuse.json \
  --markdown .export-work/pack-reuse.md
```

Use its object counts and incremental-byte results to choose targets. CDC boundaries must remain between complete
records, but independently computed CDC layouts do not preserve a stable logical shard map across datasets; the persistent trie preserves that map. See [`architecture.md`](architecture.md) for the persistent-layout invariants.
Compare intrinsic item identity separately from generated search/relation metadata;
numeric NEI indexes and tooltip changes are not changes to item identity.

Shells read `public/versions-v7.json` and accept only format 7. The temporary v6 bridge
and old `versions.json` were retired after worker takeover was established. Keep the takeover hook
and semantic-version migration so returning clients reach v7 without fetching retired manifests.
Do not pass v6 packs as reuse inputs to the v7 builder. First successful v7 bootstrap load migrates obsolete same-version cache
rows using the generic cache marker; only their unreferenced blobs are pruning candidates.

Run `npm run analyze:storage -- <older-pack> <newer-pack>` for bootstrap physical bytes/pages, detail
fan-out, unique storage including manifests, incremental installation bytes, and object counts.
Compare these measures against the previous release to catch regressions.
Profile cold/warm loads on a mobile-sized viewport and verify no lazy pages before selection and no
dataset-asset network requests on warm reload. Warm reload must read each bootstrap page at most once.

## Release gate

Stage the verified pack, deploy it, run `smoke:deploy --all-assets` against the deployed origin, and only then run
`export:publish --mode activate`. For format 7, staging publishes the manifest under `public/data/<dataset-id>/`
and copies each immutable object once into `public/assets/sha256/`; it does not duplicate an `assets/` tree per
dataset. Existing global objects are accepted only when their bytes match the requested SHA. The version index keeps
one revision per GTNH version and retains the 2.8.0 benchmark. After staging or activation, the publisher removes
global objects that are not referenced by any published v7 manifest or registered companion. Do not call a revision released until the
deployed-origin fetch succeeds.
