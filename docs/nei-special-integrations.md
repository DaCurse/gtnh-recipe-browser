# NEI views

How the browser shows NEI tabs that aren't ordinary recipes. The mod's handler and registration code is always the source
of truth for icons, positions and chances.

## One way to draw

`NeiHandlerPage.svelte` draws a `NeiPage`: a background, slots, tanks, grids and lines of text at the handler's own
positions, at 8/3 of the game's size. Phones scroll it sideways.

| Page                                                                       | Made by                                                                             |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Captured pages (`nei-*` records)                                           | The export, used as they are                                                        |
| Crops, veins, mobs, Botania, Blood Magic and others                        | `nativePages.ts`, one short function per handler with the positions from its source |
| Ore processing, material parts and tools, circuits, lenses, world-gen loot | NEI Custom Diagram scenes, drawn by `OreProcessingDiagram.svelte`                   |

- Text appears only where NEI draws it. Other facts, such as mana costs, are in the tooltip of their slot.
- `nativeInk.ts` has the text colors of the pack's dark theme, found by capturing pages in both themes. It also lists the
  values that the pack prints muted, such as `Max health: 20.0`.

## Tabs

- The dataset's handler registry gives the order, names, icons, hidden flags and catalysts. The pack builder links recipe
  types to handlers. Quests come last.
- 2.8.0 has no registry. It uses the order of 2.9.0's `handlerordering.csv` in `specialData.ts`, and the page says so.
- A handler with too many lookups gets a simpler rule: outputs for Recipes, inputs for Usages.

**Counts**

- `recipeViewCount` adds ordinary and special counts per direction. Machine usages are separate.
- Loading recipes must not replace the special count. Opening a tab for the whole game must not replace the item's counts
  with its total.
- Final counts replace estimates per dataset, item, direction and tab. A partial load or a filter never removes a tab.
- A tab that turns out to be empty is removed, and the page returns to the ordinary recipes.

**Usages of a machine or table.** NEI answers with the handler's whole list, which can be over 50,000 recipes. The browser
shows the full count, loads the list when its tab opens, and stops at 5,000 with a note. The filter covers what is loaded.
Machine Usages has no limit.

**Which item opens which page**

- The browser and the pack builder share `specialMatching.ts`. Named groups apply to their registered members, such as
  soils and catalysts, through the item's `oreDictionaryIds`. Nothing is guessed from names or wildcards.
- GregTech ore groups match only GregTech blocks.
- `nei_registry.py` follows each handler's own rules:
  - Vending Machine 0.4.105: the traded item for Recipes, payment items and currency for Usages.
  - CropsNH 2.0.142: mutation pools open from crop cards in both directions. Breeding usages include parents, soils and
    blocks underneath.
  - GregTech veins and small ores: dimension blocks open Usages. Processed forms of an ore open only Recipes.
- An item may be on a page that it doesn't open.

## Icons

| Tab                 | Icon                                           |
| ------------------- | ---------------------------------------------- |
| World-gen loot      | `minecraft:chest`, as `ForgeWorldgenLoot` says |
| Vending Machine     | `VMItems.vendingMachine`                       |
| CropsNH             | `CropsNHItemList.cropSticks`                   |
| LootBags            | `enhancedlootbags:lootbag`, damage 0           |
| Blood Magic meteors | `ModBlocks.blockMasterStone`                   |

They are read from the running game and shown like any item. Atlas positions are never hard-coded.

## CropsNH positions

From CropsNH 2.0.140, in pixels of the page:

| Page                                                                                                                                                                | Positions                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [Breeding](https://github.com/GTNewHorizons/CropsNH/blob/2.0.140/src/main/java/com/gtnewhorizon/cropsnh/compatibility/NEI/NEICropsNHCropstickBreedingHandler.java)  | Seed (75,22), parents x 44, 106, 23, 127 at y 22, soil (75,43), subsoil (75,64)  |
| [Crops](https://github.com/GTNewHorizons/CropsNH/blob/2.0.140/src/main/java/com/gtnewhorizon/cropsnh/compatibility/NEI/NEICropsNHCropHandler.java)                  | Seed, soil, subsoil x 33 at y 20, 41, 62. Outputs in three columns from (104,16) |
| [Mutation pools](https://github.com/GTNewHorizons/CropsNH/blob/2.0.140/src/main/java/com/gtnewhorizon/cropsnh/compatibility/NEI/NEICropsNHMutationPoolHandler.java) | Nine columns, 18px apart                                                         |

- Soils share one slot and cycle. Requirements and biomes are one line each, squeezed to the page's width.
- Crops prints a requirement's short text (`getDescriptionForNEI`), breeding its full text (`getDescription`).
- Mutations that only the Crop Breeder makes have no Crop Breeding page.
- The backgrounds `breeding2`, `breeding4` and `cropList` are Shadow UI 5.47 pictures, cropped like `drawBackground`:
  (5,11,166,87) or (5,11,166,85). Their license is in `assets/source/machine-ui`. To make them again:
  `npm run ui:special-backgrounds -- <Shadow.UI.v5.47.zip>`

## Ore processing

- It comes from **NEI Custom Diagram**, not GTNEIOrePlugin.
  [`DiagramBuilder`](https://github.com/GTNewHorizons/nei-custom-diagram/blob/042a8c7f643b26e2645252ef58dea9bdf41a34c6/src/main/java/com/github/dcysteine/neicustomdiagram/generators/gregtech5/oreprocessing/DiagramBuilder.java)
  picks the routes, and `LayoutHandler` places slots and lines.
- The export records every diagram and the items that open it. Positions, labels, arrows, alternatives and slot textures are the
  game's.
- The size is fixed. Two diagrams share a row when both fit.
- 2.8.0 wasn't captured this way and has no such tab.

Veins, small ores and dimensions are in [GregTech ores](gtneioreplugin-integration.md).

## Adding a category

1. Write down the handler class, its icon, its order of slots, and what a shown chance is a share of.
2. Add a small fixture and a test that points at the source.
3. Then publish a dataset with it.
