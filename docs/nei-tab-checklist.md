# NEI tab checklist

Use this release checklist for the native NEI handlers published in GTNH 2.9.0-RC-2, 2.9.0, and 2.9.1. Capture handler icons, geometry, and metadata in the disposable NESQL export. Compare representative pages against NEI before activating a new pack.

| Tab                          | Export checklist                                                                                                       | Browser checklist                                                                                                 |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Mob Info                     | Exporter uses NEI's finalized tables, including conditional drops and tooltip text.                                    | Check conditional drop tooltips and drop chances.                                                                 |
| Infernal Drops               | Configured pools and tier odds implemented. Capture NEI's exact Ender IO mob-container matches.                        | Check the Mob Info shortcut and eligible container usages.                                                        |
| Tinkers' Casting Table       | Read live casting recipes. Retain casts, outputs, fluid amounts, cast consumption and cooling time.                    | Match table icon, cast slot, fluid region and output. Check item and fluid lookups.                               |
| Tinkers' Smeltery Melting    | Read live melting recipes, output fluid volumes, input alternatives and temperatures.                                  | Match melting handler icon, ingredient slot, tank and temperature. Check molten-fluid Recipes.                    |
| Alchemic Chemistry Set       | Read the Blood Magic alchemy handler. Capture reagent slots, orb tier and LP.                                          | Match handler icon and reagent geometry. Check orb and ingredient Usages.                                         |
| Calcinator                   | Read ReagentRegistry.itemToReagentMap and preserve the reagent stack, amount and matching container NBT.               | Match handler icon and actual ingredient/output locations.                                                        |
| Blood Altar Crafting         | Capture altar inputs, outputs, minimum tier, LP and consumption rates.                                                 | Match altar icon and handler layout. Check tier metadata and exact output identity.                               |
| Shaped Orb Crafting          | Extract the native shaped recipe, including empty slots, alternatives and orb requirements.                            | Match the shaped grid and catalyst. Check recipes with multiple valid orbs.                                       |
| GT Material Tools            | Capture the native NEI Custom Diagram scenes and exact directional matcher. Retain tool NBT variants and icons.        | Render through the shared diagram renderer. Check variant matching and native labels.                             |
| GT Material Parts            | Capture native scenes, grouped parts and exact directional matcher. Retain every referenced item/fluid.                | Render through the shared diagram renderer. Check categories and related materials.                               |
| Botania Mana Pool            | Capture conversion inputs, outputs and mana costs or restrictions.                                                     | Match the pool handler's icon, slots and mana indicator.                                                          |
| Botania Petal Apothecary     | Capture petal recipes, water/seed requirements and ingredient alternatives.                                            | Match the apothecary layout and tooltip requirements.                                                             |
| Botania Runic Altar          | Capture ordered display slots, mana cost, catalysts and outputs.                                                       | Match altar layout and distinguish catalysts from consumed items.                                                 |
| Botania Pure Daisy           | Import all six native conversions and retain exact input alternatives, including placed Water.                         | Check the conversion panel and placed Water usages.                                                               |
| Botania Elven Trade          | Capture multiset inputs and the output exposed by the pinned handlers.                                                 | Match portal layout and check each trade direction.                                                               |
| Botania Brewery              | Capture recipe inputs, vessel variants, mana and resulting brew NBT.                                                   | Match brewery icon and vessel placement.                                                                          |
| Botania Floating Flowers     | Query the native handler per floating special flower. It builds the recipe from the flower NBT on demand.              | Check both directions and preserve the flower's NBT through the conversion.                                       |
| Lexica Botania               | Export item-to-entry mappings and displayed recipe references from the lexicon handler.                                | Show the lexicon entry and its recipe links.                                                                      |
| Thaumcraft Crucible Crafting | Audit existing NESQL crucible recipes against the native handler. Preserve catalyst alternatives, aspects and amounts. | Use the native Crucible icon and show required aspects in handler order. Avoid duplicating the ordinary category. |

Use the actual in-game labels and explanation text. For each new handler, verify
Recipes and Usages independently, including native catalyst behavior. Check
desktop and mobile layouts and run the full pack verification before activation.

The optional `--nei-handlers true` UI snapshot captures the registered NEI tab
icons, labels, dimensions, textures, slot coordinates and exact NBT alternatives
for six Botania handlers. This mode joins a disposable local world and waits
for the NEI item list before capturing slots. NEI uses that list to expand
wildcard metadata into its real variants. The GTNH 2.9.0 client produced 165 Mana
Infusion, 44 Petal Apothecary, 48 Runic Altar, 6 Pure Daisy, 11 Elven Trade and
21 Botanical Brewery pages. Mana costs come from the cached Mana Infusion,
Runic Altar and Brewery pages.

The Petal Apothecary and Runic Altar append a finishing ingredient in the center
slot. The snapshot records that slot separately so canonical goods conversion
can treat the renamed “Any Seed” display stack as a requirement. Mana Infusion
exposes alchemy and conjuration catalyst blocks through NEI's other slots and
includes them in its native Usages matcher. The live exporter retains exact alternatives missing from the base NESQL catalogue, including Forestry bees with specific genomes.

For the Pure Daisy preview, pass `--nei-snapshot <snapshot.json>` to
`export:process` with the GTNH 2.9.0 export session. This adds the captured
pages before processor retention so catalogue lookup can resolve the placed
Water input. The panel uses `pureDaisyOverlay.png` from Botania 1.13.42-GTNH.
When Forge links an input block to a registered fluid, the fluid also opens
the same Usages record. The recipe slot preserves the block and its tooltip
states that it needs to be placed.

Pass `--capture-nei-handlers` to the direct export to collect and retain exact
items and fluids from the native Botania, Blood Magic and Tinkers' recipe
handlers and both GT material diagram generators. The orchestrator passes the
capture to the processor automatically. Legacy UI captures import Pure Daisy
only. Validate each game's live capture and compare the browser layouts against
NEI, including the seed and Livingrock finishers, the casting fluid region and
material diagrams with NBT-bearing tools.

TConstruct 1.14.118 (RC2) and 1.14.123 expose casting and melting tanks through
cached recipe draw elements. TConstruct 1.14.124 exposes them as NEI positioned
stacks. The collector normalizes both APIs to the same fluid identity, amount
and bounds.

Regenerate the recipe backgrounds with
`python tools/machine-ui-export/native-overlays.py --mods <pinned-client-mods>`.
The extractor uses each handler's draw rectangle. The palette's flat panel
colour is transparent so the browser's existing Shadow UI panel shows underneath.
The source pixels match across the three pinned clients. The Elven Trade portal uses the first frame of Botania's animated block texture at the bounds drawn by NEI.

## Checking the ordered handler registry

Run the disposable client with `npm run ui:nei-parity -- --instance <client-instance> --output <fresh-directory>`.
Check both `nei-parity.json` and `nei-registry.json` after the process exits. A zero exit code can accompany a capture error.
Inspect `lookupUnmatched` and `lookupError` on each full handler. Check Fuel and Smelting against their actual direction lists.
Sample-only handlers get their full pages from the existing recipe or special pipeline.

With a registry-enabled dataset selected in the app URL, run
`npm run test:nei-parity -- <app-url> <playwright-module> <capture-dir>/nei-parity.json <screenshot-dir>`.
The check compares each sample's ordered tab names and first active tab in both directions.
It excludes app-only tabs from the name comparison and saves 1440px and 390px views.
Inspect the screenshots against the native capture for icon, slot, and text placement.

For the staged 2.9.2 preview run `npm run dev:nei` and use the printed URL.
The public version index stays unchanged. Use the direct export's `nei-reference.json`
as the third argument when available. It records the order in the JVM that built
the pack. Equal-priority registrations can change across separate client launches.
Append `--all-tabs` after the screenshot directory to save the first card of
every browser tab at both widths. Use the zero-based position in `results.json`
for browser images. Match native images by name and occurrence in the separate
`nei-parity.json`, since positions may differ. Tall cards use the visible viewport.
The automated comparison covers names, order and initial selection only.
Run `python tests/test_nei_export.py` to check the directional sidecar mapping.

### Staged previews

Both previews come from direct exports with the native handler capture. They
are staged under `public/data` and are not in the public version index. Run
`npm run dev:nei` for 2.9.2 and `npm run dev:nei:293` for 2.9.3. Pass each
export's own `nei-reference.json` to the parity check.

| Dataset                  | Recipes | Matching tab lists | First tab |
| ------------------------ | ------- | ------------------ | --------- |
| `2.9.2-v7-r73d3f4692a77` | 257,077 | 21 of 24           | 24 of 24  |
| `2.9.3-v7-r489efb14dc44` | 256,137 | 22 of 24           | 24 of 24  |

Each pack was built twice from the same export with identical output. Both
packs passed pack verification. The twelve samples cover both directions.
The checks cover tab names, order and the first tab. They don't check pixel
equivalence or page counts. Shared tabs keep NEI's relative order in every
list that doesn't match.

| Selection                           | Missing browser tabs                  | Evidence                                                                                                                                     |
| ----------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Seed recipes (both CropsNH samples) | Crop Gene Extractor, Scanner, LootBag | The GT frontends show seeds in extra slots. The packed production index doesn't link these outputs, or the bag's seed variant, to this crop. |
| Copper Ore usages                   | Assembly Table                        | The native Assembly Table query returns two facade variants outside the matched page set.                                                    |

In 2.9.3 only the plain growth-requirement seed sample is missing those three
tabs. The block-below sample matches. Both crop pages draw soil and block-below
requirements as item slots, with no text placeholders.

The older `2.9.2-v7-r42478fe628e3` preview predates the CropsNH subsoil
accessor fix. Replace or prune it before activating any of these previews.

The registry has no unlinked ordinary recipe types or populated GregTech
handlers. This does not imply every page mapped. Check `nei-link-report.json`
for ambiguous GT categories and `lookupUnmatched` for generic handlers.
The ore host rule for Meteor Ritual follows Blood Magic 1.9.19
`NEIMeteorRecipeHandler.matchItem`. The HTGR usage filter follows
`HighTemperatureGasCooledReactorRecipeMapFrontend.itemInputsGetter`, which
does not present HTGRLoader's programmed circuit as an input. The recipe
itself keeps that circuit.

### Remaining work

- Bespoke cards: about 11 `*SpecialCard.svelte` components remain. Move each
  handler that has a native capture to `NeiHandlerPage.svelte`, or record why
  its drawing can't be captured.
- Legacy ordering: `SPECIAL_CATEGORY_ORDER` and `NEI_SPECIAL_PRIORITIES` in
  `specialData.ts` still order special tabs. Keep them only as the labelled
  fallback for datasets without a registry.
- The missing tabs listed above.
- Per-handler slot-mapping unit tests, and desktop and 390px screenshots of
  every converted handler.
- Activating a preview in the version index. That needs the user's approval.
