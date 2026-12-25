# Known gaps

What the site doesn't do right yet, with where to start. Remove an entry when it is fixed.

## Multiblocks

`tools/multiblocks/known-differences.json` lists the exact blocks and settings. An export stops at any other difference,
so remove a fixed one there too.

| Gap                         | Cause                                 | Where to start          |
| --------------------------- | ------------------------------------- | ----------------------- |
| The Rock Crusher has no tab | The game shows its tab without blocks | Needs a fix in the game |

## Mobs

| Gap                                                                                                             | Cause                                                                                                         | Where to start                                                  |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| The Gaia Guardian, the Slimeling and the Taint Swarmer have a picture in Mob Info instead of a model that moves | The first two use drawing programs of their own, the Slimeling for its name tag. The last changes every frame | `DrawTap` for the programs, and several recordings for the last |

## Datasets

| Gap                                                                                                     | Cause                                                                         | Where to start                                                  |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Publishing a version again makes everyone download it again, even if almost nothing changed in the game | The dataset ID is a hash of everything in it, and every export gets a new one | Find what still differs between two exports of the same release |

## More differences

- [Tabs that differ from NEI](nei-tab-checklist.md#known-differences)
