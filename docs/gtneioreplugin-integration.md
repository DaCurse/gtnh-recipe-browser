# GregTech ores

GT5-Unofficial contains the maintained GTNEIOrePlugin in `src/main/java/gtneioreplugin`. Use that copy, at the release's commit
([example](https://github.com/GTNewHorizons/GT5-Unofficial/tree/529b5f42291b3bf6eceb020453f59eab12aee594/src/main/java/gtneioreplugin)),
not the old standalone plugin.

It is the source for ore veins, small ores, underground fluids, dimension blocks, ore variants and their tooltips. Ore
_processing_ and the tabs of other mods are in [NEI views](nei-special-integrations.md).

## Where to look

| Class                                     | Has                                                                                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `PluginGT5VeinStat`                       | Veins: four layers (Primary, Secondary, Between, Sporadic), height, chance, dimensions             |
| `PluginGT5SmallOreStat`                   | Small ores: block variants, height, amount per chunk, drops, dimensions                            |
| `PluginGT5OreBase`                        | The shared layout of dimension blocks, and stone variants                                          |
| `GT5OreLayerHelper`                       | Vein data, heights per dimension, chances per dimension                                            |
| `GT5OreSmallHelper`                       | Small ore data, materials, drops, enabled dimensions                                               |
| `DimensionHelper`, `ItemDimensionDisplay` | Each dimension's name, abbreviation, tier and block, `gtneioreplugin:blockDimensionDisplay_<abbr>` |

## What the dataset keeps

**Veins**

- Always four layers, even if an old export lacks one. Each has its ore block, role and material. Height and weight are
  below them.
- The chance in a dimension is `randomWeight / sum(randomWeight of all veins there)`, not the weight itself.
- A height that differs in a dimension stays with that dimension.

**Small ores**

- In this order: the block with its ore dictionary, height, amount per chunk, drops, dimensions. They have no chance.

**Dimensions**

- Exports name them by full name, internal Galacticraft name, abbreviation or old number. Always resolve them with
  `DimensionHelper`. Never guess a block.

## Adding a page

1. Find its `PluginGT5*` handler and helper classes.
2. Follow the handler's item lookup, tooltip math and order in the exporter and in a page of its own.
3. Keep the raw registry fields, so a later page needs no new export.
