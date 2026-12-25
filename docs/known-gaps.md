# Known gaps

What the site doesn't do right yet, with where to start. Remove an entry when it is fixed.

## Multiblocks

`tools/multiblocks/known-differences.json` lists the exact blocks and settings. An export stops at any other difference,
so remove a fixed one there too.

| Gap                                                                                                                                                                           | Cause                                                               | Where to start                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Four blocks can't be opened from a multiblock: `EnderIO:blockDarkSteelAnvil:3`, `thaumicbases:thaumicAnvil:3`, `thaumicbases:voidAnvil:4` and `bartworks:coloredFluidBlock:0` | They aren't in the dataset. `report.json` lists them under problems | Keep the items that multiblocks show, as the export does for special records |
| The Rock Crusher has no tab                                                                                                                                                   | The game shows its tab without blocks                               | Needs a fix in the game                                                      |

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
