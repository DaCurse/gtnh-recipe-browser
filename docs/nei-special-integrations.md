# NEI special integration anchors

Use the mod's NEI handler and registration code as the source of truth when a
special tab needs an icon or a probability. The browser exports the semantic
record and resolves the resulting live stack through the normal catalog; it
does not hardcode atlas coordinates.

## World-generation loot

Registry captures with a native scene use the NEI Custom Diagram group directly,
including its directional matches. The following reconstruction rules apply to
older exports without those scenes.

The NEI Custom Diagram `ForgeWorldgenLoot` generator declares its icon as
`ItemComponent.create(Item.getItemFromBlock(Blocks.chest), 0)`. The deterministic
browser anchor is therefore the vanilla `minecraft:chest` item at damage 0.
Forge entries are `WeightedRandomChestContent` values; their chance is
`entry.weight / sum(entry.weight)` and their min/max amounts are retained.
Roguelike Dungeons supplies weighted leaves, while Twilight Forest exposes
rarity-weighted items in its `TFTreasureTable` groups. Keep those groups as
bounded grids and normalize each group independently.

## Vending Machine

The VendingMachine NEI handler lays out `fromCurrency`/`fromItems` on the left,
an arrow in the middle, and `toItems` on the right, with requirements below.
Its machine icon is the live `VMItems.vendingMachine` stack initialized by
`VMItems.registerMultis()` (`MTEVendingMachine(...).getStackForm(1)`), not a
placeholder item or a guessed GregTech meta. Resolve that field during the
runtime export; the pack-builder repair for older sidecars matches the catalog
item by its GregTech vending-machine unlocalized name.

## Shared presentation

Every handler draws through one path. `NeiHandlerPage.svelte` renders a `NeiPage`: a background, slots, tanks, grids and
lines of text at the handler's own coordinates, at 8/3 of the game's size. Phones scroll the page sideways instead of
shrinking it. A page comes from one of three places:

- Captured pages (`nei-*` records) are used as the export recorded them.
- Semantic records, such as crops, veins, mobs, Botania and Blood Magic, are turned into a page by `nativePages.ts`. It
  has one short function per handler with the coordinates from that handler's source.
- Ore processing, material parts, material tools, circuits, lenses and world-generation loot are NEI Custom Diagram
  scenes, drawn by `OreProcessingDiagram.svelte`.

Text appears only where NEI draws it. Facts the browser knows and NEI doesn't print, such as mana costs, are in the
tooltip of the slot they belong to.

`nativeInk.ts` holds the text colors. The export runs with the light GUI, while the pack's players see the dark theme,
which recolors text by handler. The table comes from capturing the same pages with both. The same file lists the values
that the resource pack prints muted, such as `Max health: 20.0`.

The handler registry in the dataset gives tab order, names and icons. Only datasets without a registry use the order
from GTNH 2.9.0's `config/NEI/handlerordering.csv` in `specialData.ts`, and the page says so.

`recipeViewCount` combines ordinary counts with enabled special-category
counts for the Recipes/Usages direction. Machine usages remain independent.
Loading ordinary recipe shards must not overwrite the special contribution,
and opening a global special category must not replace the selected item's
counts with the global total.

### CropsNH 2.0.140 geometry

The pinned [cropstick breeding handler](https://github.com/GTNewHorizons/CropsNH/blob/2.0.140/src/main/java/com/gtnewhorizon/cropsnh/compatibility/NEI/NEICropsNHCropstickBreedingHandler.java)
places the seed sprite at (75,22), parents at x=44,106,23,127 / y=22,
soil at (75,43), and subsoil at (75,64). The
[crop output handler](https://github.com/GTNewHorizons/CropsNH/blob/2.0.140/src/main/java/com/gtnewhorizon/cropsnh/compatibility/NEI/NEICropsNHCropHandler.java)
uses seed/soil/subsoil x=33 with y=20,41,62, and a three-column output grid
starting at (104,16). The
[mutation pool handler](https://github.com/GTNewHorizons/CropsNH/blob/2.0.140/src/main/java/com/gtnewhorizon/cropsnh/compatibility/NEI/NEICropsNHMutationPoolHandler.java)
uses nine columns with 18px spacing.

`nativePages.ts` uses the cropped Shadow UI 5.47 `breeding2`, `breeding4`
and `cropList` backgrounds. Run
`npm run ui:special-backgrounds -- <Shadow.UI.v5.47.zip>` to reproduce them.
These three small PNGs inherit the resource pack attribution and license in
`assets/source/machine-ui`; their source crop is exactly the handler's
`drawBackground` rectangle, (5,11,166,87) or (5,11,166,85). Soil alternatives
share one native slot and cycle as in NEI. Requirements and liked biomes are
one line each, squeezed to the page width like the handler does. The Crops page
prints a requirement's short text (`getDescriptionForNEI`) and the breeding page
its full text (`getDescription`). Mutations that only the Crop Breeder can make
have no Crop Breeding page.

## Native ore processing

The enabled 2.9.0 ore-processing tab uses **NEI Custom Diagram 1.8.36**, rather
than GTNEIOrePlugin or an inferred recipe closure. Its
[`DiagramBuilder`](https://github.com/GTNewHorizons/nei-custom-diagram/blob/042a8c7f643b26e2645252ef58dea9bdf41a34c6/src/main/java/com/github/dcysteine/neicustomdiagram/generators/gregtech5/oreprocessing/DiagramBuilder.java)
chooses each optional route; `LayoutHandler` supplies the slot groups and
orthogonal paths. The runtime snapshot retains all 331 generated diagrams,
including alternative bath fluids, sifter outputs, electromagnetic separation,
extra recipes and distinct crushed/purified thermal-centrifuge branches.

`oreDiagram.ts` loads a verified, dataset-bound 75KB gzip matcher index only
when the item browser is active. The 102KB scene asset loads when an ore tab
opens. Both use normal asset caching, ownership and deletion accounting. The
directional matcher ignores NBT, unions ore-dictionary members and matches a
container's fluid, following the upstream handler. Main recipe counts include
the native matches and exclude the old inferred ore graph counts.

The renderer uses the exact native positions, machine labels, source arrows,
cycle alternatives and Shadow UI slot textures. It uses a fixed native size,
horizontal scrolling on phones, item/machine navigation, tooltips, full JSON
export and cached offline rendering. Original legacy graph box/rank/panning
code is removed. A lone chart is centered; two charts are mounted per page
when the available width fits both at native size without internal horizontal
scrolling. Narrow layouts use one chart, and resizing preserves the current
diagram. This also applies to global browsing of all 331 diagrams.
Other releases retain disabled legacy graphs until they get
their own validated native snapshots.

Reproduction and licensing are in
[`assets/source/ore-diagrams`](../assets/source/ore-diagrams/README.md).

## Other reusable anchors

- CropsNH pages use `CropsNHItemList.cropSticks` for crop output, pool, and
  breeding tabs.
- Enhanced LootBags uses the registered `enhancedlootbags:lootbag` item at
  damage 0 for the default tab icon.
- Blood Magic meteor pages use `ModBlocks.blockMasterStone`.
- GT ore pages and dimension-display items follow the embedded
  [GTNEIOrePlugin integration map](gtneioreplugin-integration.md), including
  its four layer rows, `DimensionHelper` abbreviations, and per-dimension
  normalized vein probabilities.

When adding another category, first record the handler class, its icon field,
its slot order, and the denominator used for any displayed chance. Then add a
focused fixture and a source-level anchor test before publishing a dataset.

## Registered ingredient-group matching

Special counts and runtime record selection share `specialMatching.ts`.
Explicit group references apply to their registered members, including soils,
under-blocks and catalysts. Runtime matching includes the item's exported
`oreDictionaryIds`; it does not infer aliases from names or expand arbitrary
wildcard metadata. GT host-ore groups retain their narrower GT-block restriction.
The browser and pack builder also share direction/payload reference extraction.
Final loaded counts override estimates per dataset, item, direction and tab;
partial batches and text filters never erase an otherwise valid tab. A confirmed
empty item tab is removed and the pane returns to its ordinary recipe direction.

## Registry-backed views

The native snapshot supplies the handler order, direction ranks, hidden flags, catalysts and icons.
The pack builder links recipe maps and categories to handler IDs. Generic pages use a `nei-` view ID and retain native lookup lists.
Where a handler exceeds the lookup budget, the registry records a role-based fallback.
The browser merges these views with ordinary recipes before selecting the first tab. Quests follows the registered tabs.
Datasets without a registry show the legacy order with an inline note.

For GTNH 2.9.2, `nei_registry.py` follows the pinned handler methods.
Vending Machine 0.4.105 tests trade outputs for crafting and payment items
and currency for usage. CropsNH 2.0.142 mutation pools resolve crop cards in
both directions. Breeding usages include parents, soils and under-block
requirements. GT5's vein and small ore handlers accept dimension display
items for usages. Processing aliases therefore apply only to production
for those registry records. The complete display payload remains available
even when a displayed item does not open the tab.
