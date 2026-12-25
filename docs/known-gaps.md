# Known gaps

What the site doesn't do right yet, with where to start. Remove an entry when it is fixed.

## Multiblocks

`tools/multiblocks/known-differences.json` lists the exact blocks and settings. An export stops at any other difference,
so remove a fixed one there too.

| Gap                                                                                                                                                                           | Cause                                                                                                              | Where to start                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Mana Pools, Mana Pylons, Natura Pylons and the Altar of GregoriusT's Blood aren't drawn. The tab lists them, and their place is empty. This affects seven multiblocks         | Special renderers of the mods draw these blocks, and `BrowserMultiblockCapture` can't record those                 | Record what special renderers draw                                           |
| The Neutron Activator's height stops at 64. The game goes up to 256                                                                                                           | All 256 values take about ten minutes of the game                                                                  | The levels repeat, so build the higher ones from the recorded ones           |
| The Lapotronic Supercapacitor has wrong blocks when all three sliders are moved, and the list of what fits can have one line more or less                                     | The game stops building when the capacitor is too strong for the glass. The tab shows that for the first tier only | Record which combinations are cut short                                      |
| The Electric Implosion Compressor lacks an inner face on four glass blocks at tier 8                                                                                          | Faces between see-through blocks are recorded for the first setting that has such blocks next to each other        | Record them again when a slider changes the block next to the glass          |
| Four blocks can't be opened from a multiblock: `EnderIO:blockDarkSteelAnvil:3`, `thaumicbases:thaumicAnvil:3`, `thaumicbases:voidAnvil:4` and `bartworks:coloredFluidBlock:0` | They aren't in the dataset. `report.json` lists them under problems                                                | Keep the items that multiblocks show, as the export does for special records |
| The Rock Crusher has no tab                                                                                                                                                   | The game shows its tab without blocks                                                                              | Needs a fix in the game                                                      |

## Items

| Gap                                                                                      | Cause                                                                                             | Where to start                                                             |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 104 items have an error report as their tooltip: 102 BuildCraft facades, 2 from Forestry | The mods fail while the export reads the name or tooltip, for example of the block a facade shows | Keep only the item's name in `ItemTooltip`, and list the item as a problem |

## Quests

| Gap                                                                                            | Cause                                                | Where to start                                                               |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------- |
| The mob of a kill or meeting task stands still. In the game it turns around once in 30 seconds | Mob Info has one picture of each mob, from the front | Record each mob from several sides, tilted by 15° as in `PanelEntityPreview` |
| `SpecialMobs.SpecialEnderman` has no picture, and shows this name                              | Mob Info has no page for it                          | Record the mobs that quests ask for as well                                  |

## Datasets

| Gap                                                                                                     | Cause                                                                         | Where to start                                                  |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Publishing a version again makes everyone download it again, even if almost nothing changed in the game | The dataset ID is a hash of everything in it, and every export gets a new one | Find what still differs between two exports of the same release |

## More differences

- [Tabs that differ from NEI](nei-tab-checklist.md#known-differences)
