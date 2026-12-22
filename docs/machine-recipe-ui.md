# Native recipe UI

`SlotSurface.svelte` paints original ModularUI 18x18 item/fluid cells as one tiled
grid, or as one SVG layer of positioned cells and overlays. Ingredient icons are
frameless inside it. Standalone `ItemIcon` instances use the same thin native
frame; bare landing icons keep their outline/shadow treatment.

## Runtime geometry

The GTNH 2.9.0 snapshot uses its GT5-Unofficial 5.09.54.265 frontend registry.
An opt-in adapter in a disposable client reads `RecipeMap.ALL_RECIPE_MAPS`, slot
position getters, overlays, and actual `createNEITemplate` widgets, including
custom progress paths. It captures 172 maps across 55 frontend classes. The
registry matches 166 of the 178 exported recipe categories; most others are
non-GregTech crafting/aspect views.

Source anchors, pinned to the release:

- [RecipeMapFrontend](https://github.com/GTNewHorizons/GT5-Unofficial/blob/5.09.54.265/src/main/java/gregtech/api/recipe/RecipeMapFrontend.java)
- [UIHelper](https://github.com/GTNewHorizons/GT5-Unofficial/blob/5.09.54.265/src/main/java/gregtech/common/gui/modularui/UIHelper.java)
- [GTNEIDefaultHandler](https://github.com/GTNewHorizons/GT5-Unofficial/blob/5.09.54.265/src/main/java/gregtech/nei/GTNEIDefaultHandler.java)
- [DistillationTowerFrontend](https://github.com/GTNewHorizons/GT5-Unofficial/blob/5.09.54.265/src/main/java/gregtech/api/recipe/maps/DistillationTowerFrontend.java)
- [AssemblyLineFrontend](https://github.com/GTNewHorizons/GT5-Unofficial/blob/5.09.54.265/src/main/java/gregtech/api/recipe/maps/AssemblyLineFrontend.java)

`machineUiFor` requires the release, source mod, category name, dimensions and
ingredient slot indices to agree. Identical layouts can share a display name;
distinct ambiguous layouts are rejected. Overlapping slots are rejected because
some frontends replace them with recipe-specific rotating stack lists. Eye of
Harmony also has exported fluid requirements outside its native input slots.
These cases, other releases and non-GT categories retain their exported grid.
No recipe is squeezed into an incompatible native layout.

The snapshot captures textured widgets and their progress suppliers. Arbitrary
OpenGL callbacks and recipe-dependent overlays are not translated. Existing
recipe metadata appears as labelled NEI-style text. Progress is a decorative
recipe preview rather than live machine state.
Ingredients, amounts, chances, groups and exports are unchanged. Both renderers
share `RecipeGrid` for cycling, chooser dialogs, tooltips and navigation. Native
layouts use a shared 48px slot scale and scroll inside the card on narrow screens.

## Stack and tier labels

Item amounts sit bottom-right; fluid amounts are smaller at bottom-left, matching
`FixedPositionedStack.drawFluidAmount`. Both use Minecraft text with a contrasting
outline. Zero-amount inputs display NC at top-left. Output chance badges also sit
top-left, with up to two decimal places. NC/chance use NEI's default `#FDD835`,
verified in `Badge` and `ColorUtils` from NotEnoughItems 2.8.155-GTNH. Alternative
counts are a compact top-right hint with complete accessible labels/tooltips.

Voltage labels use the colours from `GTValues.TIER_COLORS` without text decorations:
MV is gold (`fmt-6`), UV is dark green (`fmt-2`). Power calculations are unchanged.
Recipe details use the theme's Minecraft text colour on its native background, following
NEI's Total / Usage / Voltage / Amperage / Time labels. Hover text explains
tier names, processing time, current, total energy, per-tick power and known
machine-specific requirements. Unrestricted machine voltage ceilings accept
both missing values and MessagePack's `null`, preserving multiblock machine usages.

Small recipes stay in cards up to 550px wide. Larger layouts can span the recipe
row. Fallback grids use a compact arrow column, avoiding a few pixels of needless
horizontal overflow when a large recipe fits a chain card. Decorative source
logos are identified by the template's actual `ui.logo` object and contained
within its background; functional slot/widget coordinates are unchanged.

## Custom quantities

Eye of Harmony stores its real long item counts in `mSpecialItems`, while the
normal GT recipe contains stacks of one. Its frontend reads
`getItemStackToTrueStackSizeMap` for overlays and tooltips. The opt-in adapter also
captures all 43 `EyeOfHarmonyRecipe` records, including true output counts,
solid-mass percentages, fluid quantities, gas requirements and base duration.
Processing rejects duplicate triggers, unexpected NBT and quantities outside
JavaScript's exact integer range.

`recipeFrontendPresentation.ts` lazily loads this release-specific supplement
only when materializing Eye of Harmony recipes, including chain steps. Every
output identity and the complete output sets must agree before it is applied.
It creates new domain recipes without modifying immutable packed assets.
Raw star matter is labelled as an optional boost rather than a zero-amount NC
ingredient. The supplement is shell-cached for offline use. All recipe ingredient
tooltips show exact counts/litres and output chances; custom notes add solid mass
and total-item information where NEI supplies it.

Source: [EyeOfHarmonyFrontend](https://github.com/GTNewHorizons/GT5-Unofficial/blob/5.09.54.265/src/main/java/tectech/recipe/EyeOfHarmonyFrontend.java),
[EyeOfHarmonyRecipeStorage](https://github.com/GTNewHorizons/GT5-Unofficial/blob/5.09.54.265/src/main/java/tectech/recipe/EyeOfHarmonyRecipeStorage.java).

## Reproduce

Read `agent-data-export-runbook.md` first. Use a completed, validated disposable
2.9.0 export as input. Setup requires a fresh destination under `.export-work`;
it builds an independent exporter copy and copies only the client resources
needed for startup. Player saves and upstream submodules are not modified.

```sh
python tools/machine-ui-export/setup.py \
  --prepared-export .export-work/2.9.0-direct \
  --output .export-work/ui-snapshot-new
npm run ui:extract -- \
  --instance .export-work/ui-snapshot-new/client-instance \
  --output .export-work/ui-snapshot-new/frontend-layouts.json \
  --java /usr/lib/jvm/java-21-openjdk/bin/java
python tools/machine-ui-export/process.py \
  --snapshot .export-work/ui-snapshot-new/frontend-layouts.json \
  --mods .export-work/ui-snapshot-new/client-instance/.minecraft/mods \
  --resource-pack .export-work/shadow-ui-5.47/Shadow.UI.v5.47.zip
npm run ui:atlas
npm run quality
```

The launcher reuses validated cached assets by default; `--download true` permits
missing official hashed launcher assets to be fetched. The adapter runs at the
main menu, writes the snapshot, and exits without loading a world or running the
NESQL recipe export. Runtime logs/snapshots stay private. Run processing before
atlas packing: processing restores originals; packing interns shared UV crops.

Four public images are needed: the 35 KB atlas, two native slot PNGs and the
original 64x64 GregTech `nei_single_recipe` panel. The panel uses its native
two-pixel nine-slice border. It replaces the dark rounded card surface.
They are shell-cached for offline use. Original pixels, licences and provenance
are preserved in `assets/source/machine-ui`. No immutable dataset is rebuilt.

The recipe theme applies **Shadow UI v5.47**, the latest standard
GTNH 2.9.X release checked on 2026-11-06. Its official release ZIP size and SHA-256
were verified before extraction. `process.py --resource-pack <Shadow.UI.v5.47.zip>`
applies resource-pack overrides to panels, slots, overlays, progress frames,
logos and custom diagrams before atlas packing, preserving original pixels.
118 of the 121 selected resources are overridden. Layouts and timings still
come from the verified GTNH runtime. GUI text colour `#BFBFBF` and shadows come
from the pack's `dark_mode_utils` metadata, matching its dark textures. Original
mod textures provide the fallback for resources the pack does not replace.
Release attribution, licence and hashes are preserved alongside the sources.

## Progress previews

The adapter reads the actual ProgressBar empty/full UVs, direction, image size,
and samples its supplied progress over the shared cycle. Processing compresses
linear sample runs. The browser uses the 200-tick / 10-second NEI cycle, discrete
source-image steps and native fill directions. Assemblyline split paths retain
their independent suppliers; circular bars follow ModularUI's four quadrant
wipes rather than a pie-shaped mask. Offscreen and hidden-tab animations pause;
reduced-motion preferences show a static halfway frame. No animation changes
recipe timing or item quantities.

Source: [ModularUI ProgressBar](https://github.com/GTNewHorizons/ModularUI/blob/1.3.4/src/main/java/com/gtnewhorizons/modularui/common/widget/ProgressBar.java).

## Pixel typography

The active fonts derive from Idrees Hassan's proportional Minecraft-Font under
OFL-1.1. Sources and pinned hashes are in `assets/source/minecraft-pixel-font`.
`tools/build-minecraft-font.py` builds renamed WOFF2 derivatives with whole-pixel
bearings/advances at 9px and 18px, retaining the original glyph shapes. Half-cell
source bearings and tracking are removed, and font/line sizes and letter spacing
are aligned. The two web fonts total about 14 KB (including the complete embedded OFL licence). The old font used a ten-pixel
design grid at fractional sizes such as 14px/16px.

At device scale 1, a browser canvas sample produced 44 intermediate edge-alpha
levels with the old font at 16px and zero with the replacement at 9px/18px.
This checks aligned text rasterization; browser zoom, display scaling and
fractional positioning can still affect screen rendering.

Eye of Harmony's source draws output counts at half size. The presentation
adapter preserves that hint; long quantities elsewhere also use compact text
when a full-size label would exceed its cell. Exact values stay in tooltips.

## Verification

`tests/machine-ui.test.ts` checks tower ordering, the three-part assembly path,
capacity/release/overlap guards, duplicate-name handling, atlas bounds and tier
formats. Browser checks exercise real machine data, amount/NC/voltage labels,
fallback grids, navigation, responsive containment and the three-image budget:

```sh
npm run test:machine-ui -- <base-url> <playwright-module> [screenshots]
```

Existing catalogue-based browser checks should start at `?page=items`, since the
root URL now opens the landing page.

## Thaumcraft infusion and Magical Crafting

`thaumcraftUi.ts` adapts the GTNH 2.9.0 export to the actual **Aspect Recipe Index
1.1.6** layouts. It uses the shared `MachineRecipeStage` and `RecipeGrid`; an
optional frame switch leaves the original Thaumcraft artwork visible instead of
painting generic slots over it. Item interactions, alternatives, counts, tooltips
and touch gestures remain shared with every other recipe card.

Infusion reverses the exporter's `componentFillOrder` to recover surrounding
component order, places the central input at (75,63), and uses ARI's clockwise
40px-radius ring starting at the top. Positions reproduce Minecraft's float
sine-table arithmetic. Aspects are sorted by descending amount and distributed
over rows of up to seven, using ARI's spacing. Arcane crafting uses the native
(47,75,103) × (38,65,92) grid, output above it, and vis below. All UV coordinates,
scales and the wand's opacity come from the release handlers. Projections retain
every original ingredient and never mutate packed recipes. Version/category and
shape mismatches keep the standard fallback renderer.

Sources:

- [TemplateThaumHandler](https://github.com/GTNewHorizons/AspectRecipeIndex/blob/1.1.6/src/main/java/com/gtnewhorizons/aspectrecipeindex/nei/TemplateThaumHandler.java)
- [InfusionRecipeHandler](https://github.com/GTNewHorizons/AspectRecipeIndex/blob/1.1.6/src/main/java/com/gtnewhorizons/aspectrecipeindex/nei/InfusionRecipeHandler.java)
- [ShapedArcaneRecipeHandler](https://github.com/GTNewHorizons/AspectRecipeIndex/blob/1.1.6/src/main/java/com/gtnewhorizons/aspectrecipeindex/nei/arcaneworkbench/ShapedArcaneRecipeHandler.java)
- Read-only exporter: `ThaumcraftRecipeProcessor.componentFillOrder` and
  `PrintAspects` in `nesql-exporter@ShadowTheAge`.

The source texture is **original Thaumcraft artwork**, not a Shadow UI override.
Extract the pinned client texture without recoloring or resampling:

```sh
npm run ui:thaumcraft -- --jar <mods/Thaumcraft-1.7.10-4.2.3.5.jar>
```

The tool checks the jar digest and records the resource path, texture checksum,
renderer version and extraction method under `assets/source/machine-ui/thaumcraft`.
The same unchanged PNG is shell-cached for offline use. Research unlocks and
infusion instability are not invented: the current recipe export does not carry
their full runtime state.

## Captured NEI pages

`npm run ui:nei-art -- <capture-dir> 2.9.2` packs the Shadow UI backgrounds and writes the atlas index and provenance.
The browser selects a crop by handler class and tab name. Item coordinates refer to the sprite inside the slot.
Tank coordinates refer to the fluid region itself. Narrow screens scroll the stage horizontally.
Two Multiblock Structure handlers require an open recipe window for drawing and have no captured background.

The art shows a handler's first page. Handlers that assemble their background from the recipe, such as Bee Produce or
Villager Trades, are listed in `BACKGROUNDS` in `src/lib/special/nativePages.ts`, which places parts of the art per page.
Tanks, power bars, branches and research icons that a handler draws itself are captured by
`BrowserNeiRegistryCapture.drawnByHandler`. `tools/machine-ui-export/research-icons.py` packs the pictures of the research
icons. How to compare a tab with the game is in [`nei-tab-checklist.md`](nei-tab-checklist.md#looking-at-each-page).

The 2.9.2 atlas contains 149 backgrounds. The artwork index also
maps texture-backed tab icons separately from catalog goods. For native
diagram groups, `BrowserOreDiagramExporter` records the live scene and
item matches. Material tools, material parts, ore processing and world-gen
loot share the diagram renderer. The generic page adapter keeps quantities
with their alternatives so the visible count changes with the displayed stack.
