# NEI views

How the browser shows NEI's special tabs, beyond ordinary recipes. The mod's handler and registration code is always the
source of truth for icons, positions and chances.

## One way to draw

`NeiHandlerPage.svelte` draws a `NeiPage`: a background, slots, tanks, grids and lines of text at the handler's own
positions, at 8/3 of the game's size. Phones scroll it sideways.

| Page                                                                       | Made by                                                                             |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Captured pages (`nei-*` records)                                           | The export, used as they are                                                        |
| Crops, veins, mobs, Botania, Blood Magic and others                        | `nativePages.ts`, one short function per handler with the positions from its source |
| Ore processing, material parts and tools, circuits, lenses, world-gen loot | NEI Custom Diagram scenes, drawn by `OreProcessingDiagram.svelte`                   |

- Text appears only where NEI draws it. Other facts, such as mana costs, are in the tooltip of their slot.
- `nativeInk.ts` has the text colors of the pack's dark theme, found by capturing pages in both themes. It also lists
  the values that the pack prints muted, such as `Max health: 20.0`.

## Tabs

- The dataset's handler registry gives the order, names, icons, hidden flags and catalysts. The pack builder links
  recipe types to handlers. Quests come last.
- 2.8.0 predates the registry. It uses the order of 2.9.0's `handlerordering.csv` in `specialData.ts`, and the page says
  so.
- A handler with too many lookups gets a simpler rule: outputs for Recipes, inputs for Usages.

**Counts**

- `recipeViewCount` adds ordinary and special counts per direction.
- The special count stays when recipes load, and an item's counts stay when a tab for the whole game opens.
- Final counts replace estimates per dataset, item, direction and tab.
- A tab that turns out to be empty after a full load is removed, and the page returns to the ordinary recipes.

**Usages of a machine or table.** NEI answers with the handler's whole list, up to the machine's tier. The list loads
when its tab opens. `machineLists` in `dataset.ts` says which lists a machine has:

- Which tabs: the catalysts in the handler registry. For 2.8.0, the recipe types of the machine.
- Which tier: [`machine-crafters.json`](machine-crafters.md).
- How many recipes: `recipeCounts`, which is stored with each version.

**Which item opens which page**

- The browser and the pack builder share `specialMatching.ts`. Named groups apply to their registered members, such as
  soils and catalysts, through the item's `oreDictionaryIds`.
- GregTech ore groups match only GregTech blocks.
- `nei_registry.py` follows each handler's own rules:
  - Vending Machine 0.4.105: the traded item for Recipes, payment items and currency for Usages.
  - CropsNH 2.0.142: mutation pools open from crop cards in both directions. Breeding usages include parents, soils and
    blocks underneath.
  - GregTech veins and small ores: dimension blocks open Usages. Processed forms of an ore open only Recipes.

## Icons

| Tab                 | Icon                                           |
| ------------------- | ---------------------------------------------- |
| World-gen loot      | `minecraft:chest`, as `ForgeWorldgenLoot` says |
| Vending Machine     | `VMItems.vendingMachine`                       |
| CropsNH             | `CropsNHItemList.cropSticks`                   |
| LootBags            | `enhancedlootbags:lootbag`, damage 0           |
| Blood Magic meteors | `ModBlocks.blockMasterStone`                   |

They are read from the running game and shown like any item.

## CropsNH positions

From CropsNH 2.0.140, in pixels of the page:

| Page                                                                                                                                                                | Positions                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [Breeding](https://github.com/GTNewHorizons/CropsNH/blob/2.0.140/src/main/java/com/gtnewhorizon/cropsnh/compatibility/NEI/NEICropsNHCropstickBreedingHandler.java)  | Seed (75,22), parents x 44, 106, 23, 127 at y 22, soil (75,43), subsoil (75,64)  |
| [Crops](https://github.com/GTNewHorizons/CropsNH/blob/2.0.140/src/main/java/com/gtnewhorizon/cropsnh/compatibility/NEI/NEICropsNHCropHandler.java)                  | Seed, soil, subsoil x 33 at y 20, 41, 62. Outputs in three columns from (104,16) |
| [Mutation pools](https://github.com/GTNewHorizons/CropsNH/blob/2.0.140/src/main/java/com/gtnewhorizon/cropsnh/compatibility/NEI/NEICropsNHMutationPoolHandler.java) | Nine columns, 18px apart                                                         |

- Soils share one slot and cycle. Requirements and biomes are one line each, squeezed to the page's width.
- Crops prints a requirement's short text (`getDescriptionForNEI`), breeding its full text (`getDescription`).
- The backgrounds `breeding2`, `breeding4` and `cropList` are Shadow UI 5.47 pictures, cropped like `drawBackground`:
  (5,11,166,87) or (5,11,166,85). Their license is in `assets/source/machine-ui`. To make them again:
  `npm run ui:special-backgrounds -- <Shadow.UI.v5.47.zip>`

## Ore processing

- It comes from **NEI Custom Diagram**.
  [`DiagramBuilder`](https://github.com/GTNewHorizons/nei-custom-diagram/blob/042a8c7f643b26e2645252ef58dea9bdf41a34c6/src/main/java/com/github/dcysteine/neicustomdiagram/generators/gregtech5/oreprocessing/DiagramBuilder.java)
  picks the routes, and `LayoutHandler` places slots and lines.
- The export records every diagram and the items that open it. Positions, labels, arrows, alternatives and slot textures
  are the game's.
- The size is fixed. Two diagrams share a row when both fit.
- The tab exists from 2.9.0 on.

Veins, small ores and dimensions are in [GregTech ores](gtneioreplugin-integration.md).

## Adding a category

1. Write down the handler class, its icon, its order of slots, and what a shown chance is a share of.
2. Add a small fixture and a test that points at the source.
3. Then publish a dataset with it.
