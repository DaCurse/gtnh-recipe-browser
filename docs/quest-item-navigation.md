# Links between quests and items

A quest shows the exact item it was exported with. A click opens the best matching item page.

## From a quest to an item

`itemNavigationResolver` (`src/lib/items/itemNavigation.ts`) picks the page when the dataset is built:

1. The item itself, if it has crafting recipes.
2. Otherwise an equivalent item: one with crafting recipes, then one with NEI pages, then the one with most usages.

- Equivalent means the same registry ID, metadata and NBT. The order of NBT keys doesn't matter.
- A value may be missing only if the mod's source proves its default. The one case is a GregTech tool's mode:
  `getToolMode` reads a missing mode as zero, and `getToolWithStats` writes `GT.ToolStats.Mode:0b` (5.09.54.265).
- Material, enchantments, charge, durability and other modes always count.
- Names, pictures and lists of aliases are never used. Unknown NBT stays without a link.

## From an item to its quests

The questbook build (`tools/questbook/links.ts`) also writes, tied to the exact dataset:

- Quest previews and 16 small files that say which items belong to which quests. Tabs and vending requirements use them
  without the whole questbook.
- One file with everything each quest needs and gives. It loads when a Quests tab opens.

Recipes list quests that give the item, also as a choice. Usages list quests that need it. Each task compares NBT the way
the quest says: ignored, partial or exact.

The tab uses BetterQuesting's NEI page. The game's own tab is hidden, because it knows only the quests that a new player has
unlocked.

Opening a quest loads the whole questbook, which is stored separately.

## Details

- Links use `q` and the quest's whole 128-bit ID in base 36. The build checks that every ID converts back.
- "OR" in retrieval tasks follows `PanelTaskRetrieval.itemExtraInfo` and `PresetColor.TEXT_HIGHLIGHT`. The color is in
  `src/lib/questbook/theme.ts`.
- Secret quests are hidden on chapter maps until the player shows them. Search always finds them, and "Show in chapter" reveals them.
