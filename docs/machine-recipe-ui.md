# Machine recipe layouts

Recipes are drawn with the game's own slot positions, textures and progress bars.

- `SlotSurface.svelte` draws the 18×18 ModularUI slots, as a tiled grid or as positioned cells with overlays. A single
  `ItemIcon` uses the same frame, and landing page icons keep their outline.
- `RecipeGrid` handles cycling, choosers, tooltips and links for every layout.
- A slot is 48px. Wide layouts scroll inside the card on narrow screens.

## Where layouts come from

`src/lib/generated/machine-ui.json` and its images were captured once from the 2.9.0 client, with GT5-Unofficial
5.09.54.265:

- It has 172 recipe maps of 55 frontend classes, read from `RecipeMap.ALL_RECIPE_MAPS`, the slot getters, overlays and
  the real `createNEITemplate` widgets, including special progress paths.
- 166 of the 178 exported recipe types match. The rest are mostly crafting and aspects.
- The capture tool fitted only that release and is gone. Commit `98609def` still has it in `tools/machine-ui-export`.

A machine uses its captured layout only when `machineUiFor` finds the same mod, name, size and slots, in a release that
shares the layout. Otherwise it keeps the exported grid. That is the case for:

- New or changed machines of other releases, and types that aren't GregTech's
- Different layouts with the same name. Identical ones may share a name
- Overlapping slots, because some frontends replace them with rotating lists

`sharedLayouts` in `machineUi.ts` lists the releases:

| Release        | Captured layouts it uses                                            |
| -------------- | ------------------------------------------------------------------- |
| 2.9.0 to 2.9.3 | All. Centrifuges and the Heliofusion Exoticizer changed after 2.9.0 |
| 2.9.0-RC-2     | All but fuels                                                       |
| 2.8.0          | The three assembly lines                                            |

Before adding a release, compare the `*Frontend` classes, `UIHelper` and the `*RecipeMaps` of its GT5-Unofficial tag with
5.09.54.265. The slot check catches a changed number of slots, but not slots or arrows that only moved.

On phones a layout that is too wide loses the empty space beside its slots, then shrinks until it fits.

Not captured: free OpenGL drawing and overlays that depend on the recipe. Known recipe data is shown as NEI-style text.

Sources in GT5-Unofficial 5.09.54.265:
[RecipeMapFrontend](https://github.com/GTNewHorizons/GT5-Unofficial/blob/5.09.54.265/src/main/java/gregtech/api/recipe/RecipeMapFrontend.java),
[UIHelper](https://github.com/GTNewHorizons/GT5-Unofficial/blob/5.09.54.265/src/main/java/gregtech/common/gui/modularui/UIHelper.java),
[GTNEIDefaultHandler](https://github.com/GTNewHorizons/GT5-Unofficial/blob/5.09.54.265/src/main/java/gregtech/nei/GTNEIDefaultHandler.java),
[DistillationTowerFrontend](https://github.com/GTNewHorizons/GT5-Unofficial/blob/5.09.54.265/src/main/java/gregtech/api/recipe/maps/DistillationTowerFrontend.java),
[AssemblyLineFrontend](https://github.com/GTNewHorizons/GT5-Unofficial/blob/5.09.54.265/src/main/java/gregtech/api/recipe/maps/AssemblyLineFrontend.java)

## Labels

| Label              | Place and look                                                       |
| ------------------ | -------------------------------------------------------------------- |
| Item amount        | Bottom right                                                         |
| Fluid amount       | Bottom left and smaller, like `FixedPositionedStack.drawFluidAmount` |
| `NC`, not consumed | Top left, NEI yellow `#FDD835` (NotEnoughItems 2.8.155-GTNH)         |
| Output chance      | Top left, same yellow, up to two decimals                            |
| Alternatives       | Small count at the top right, with the full text in the tooltip      |
| Voltage            | Colors of `GTValues.TIER_COLORS`: MV gold, UV dark green             |

- Details use NEI's labels: Total, Usage, Voltage, Amperage, Time. Tooltips explain tiers, time, current, energy and
  known requirements.
- A machine without a voltage limit may have no value or `null`. Both mean unlimited.
- Long amounts use small text. The tooltip has the exact number.
- Small recipes stay in cards of up to 550px. Large ones take the whole row.
- Exported grids have a narrow arrow column, so large recipes fit a chain card.
- Logos are recognized by the template's `ui.logo` and kept inside the background.

## Progress bars

- Empty and full pictures, direction, size and speed come from the game. A cycle is 200 ticks, or 10 seconds, in the
  picture's own steps.
- Assembly Line paths move separately. Round bars fill in four quarters, as in
  [ModularUI](https://github.com/GTNewHorizons/ModularUI/blob/1.3.4/src/main/java/com/gtnewhorizons/modularui/common/widget/ProgressBar.java).
- They pause off screen and in hidden tabs. With reduced motion they stand still at half.

## Eye of Harmony

Its recipes hold stacks of one. The real amounts are in `mSpecialItems`, and the game draws them at half size.

- The capture has all 43 `EyeOfHarmonyRecipe` records: amounts, solid mass, fluids, gas and base time.
- `recipeFrontendPresentation.ts` loads them only for these recipes, also in chains, and only applies them when every
  output matches.
- Star matter is an optional boost.
- It keeps the exported grid, which has a place for the fluids that the game leaves out.

Sources:
[EyeOfHarmonyFrontend](https://github.com/GTNewHorizons/GT5-Unofficial/blob/5.09.54.265/src/main/java/tectech/recipe/EyeOfHarmonyFrontend.java),
[EyeOfHarmonyRecipeStorage](https://github.com/GTNewHorizons/GT5-Unofficial/blob/5.09.54.265/src/main/java/tectech/recipe/EyeOfHarmonyRecipeStorage.java)

## Thaumcraft

`thaumcraftUi.ts` follows **Aspect Recipe Index 1.1.6**. Thaumcraft's artwork takes the place of slots.

- **Infusion:** the center item is at (75,63). Components form a clockwise ring of 40px radius that starts at the top,
  with Minecraft's own sine table. `componentFillOrder` gives their order back.
- **Aspects:** most first, in rows of up to seven.
- **Arcane crafting:** the grid is at x 47, 75, 103 and y 38, 65, 92, with the output above and vis below.
- If the version, type or shape doesn't match, the exported grid is used.

The texture is Thaumcraft's own. This extracts it unchanged, checks the jar and records its origin:

```sh
npm run ui:thaumcraft -- --jar <mods/Thaumcraft-1.7.10-4.2.3.5.jar>
```

Sources:
[TemplateThaumHandler](https://github.com/GTNewHorizons/AspectRecipeIndex/blob/1.1.6/src/main/java/com/gtnewhorizons/aspectrecipeindex/nei/TemplateThaumHandler.java),
[InfusionRecipeHandler](https://github.com/GTNewHorizons/AspectRecipeIndex/blob/1.1.6/src/main/java/com/gtnewhorizons/aspectrecipeindex/nei/InfusionRecipeHandler.java),
[ShapedArcaneRecipeHandler](https://github.com/GTNewHorizons/AspectRecipeIndex/blob/1.1.6/src/main/java/com/gtnewhorizons/aspectrecipeindex/nei/arcaneworkbench/ShapedArcaneRecipeHandler.java),
and `ThaumcraftRecipeProcessor.componentFillOrder` and `PrintAspects` in the exporter

## Captured NEI pages

Every export draws each handler's empty page with Shadow UI. When a release adds or changes a tab, pack those pictures
and commit the result:

```sh
npm run ui:nei-art -- <version>
```

`--add` keeps the pictures there are and adds the tabs that only `<version>` has, such as those of 2.8.

- The app picks a picture by handler class and tab name. The same index has the tab icons that are textures.
- Item positions mean the item inside the slot. Tank positions mean the fluid itself.
- The picture shows a handler's first page. Handlers that build their background from the recipe, such as Bee Produce or
  Villager Trades, are in `BACKGROUNDS` in `src/lib/special/nativePages.ts`, which places the parts per page.
- Tanks, power bars, branches and research icons that a handler draws itself are captured by
  `BrowserNeiRegistryCapture.drawnByHandler`. `tools/ui-art/research-icons.py` packs the research icons.
- Amounts stay with their alternatives, so they change together.
- `BrowserOreDiagramExporter` records diagrams. Material tools and parts, ore processing and world-gen loot share one
  renderer.
- The two Multiblock Structure handlers need an open recipe window and have no picture. The app draws
  [the structures](multiblocks.md) in 3D.

[Comparing tabs with NEI](nei-tab-checklist.md#looking-at-each-page) explains how to check a tab.

## Textures

- They come from **Shadow UI v5.47**, checked by size and SHA-256. It replaces 118 of the 121 textures used, and the
  mods' own fill the rest.
- Text is `#BFBFBF` with a shadow, from the pack's `dark_mode_utils`.
- Pages need four images: the 35 KB atlas, two slots and GregTech's 64×64 `nei_single_recipe` panel with its two-pixel
  border. They are stored with the app for offline use.
- Originals, licenses and hashes are in `assets/source/machine-ui`.

## Fonts

- They derive from Idrees Hassan's Minecraft-Font (OFL 1.1). Sources and hashes are in
  `assets/source/minecraft-pixel-font`.
- `tools/build-minecraft-font.py` puts the spacing on whole pixels at 9px and 18px and keeps the glyph shapes. Both
  fonts together are about 14 KB with the license.
- At 9px and 18px the edges are sharp. The font before had 44 levels of blur at 16px. Browser zoom and display scaling
  can still soften them.

## Checks

- `tests/machine-ui.test.ts`: tower order, the three Assembly Line paths, layout matching, duplicate names, atlas
  limits, tiers
- `npm run test:browser -- machine-ui`: labels, exported grids, links, narrow screens and the number of images, with
  real data

Browser checks that need the item list start at `?page=items`, because the root is the landing page.
