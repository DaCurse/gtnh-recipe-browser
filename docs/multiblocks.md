# Multiblock Structure

The tab shows a multiblock in 3D, as BlockRenderer6343 does in NEI. Recipes and Usages of the controller and of every
block in it have the tab.

## Controls

| In the game                       | In the app                                                       |
| --------------------------------- | ---------------------------------------------------------------- |
| Left drag                         | Drag, one finger or the arrow keys: turn                         |
| Middle drag                       | Right, middle or Shift drag, two fingers: move                   |
| Wheel, right drag                 | Wheel, pinch, `+` and `-`: zoom                                  |
|                                   | Double click or double tap: first view                           |
| Hover                             | Hover or tap: tooltip, with hint dot and valid hatches           |
| Right click                       | Click or tap: mark the block and list what fits there            |
| Sliders for tier, layer, channels | The same, with the same limits. The wheel changes a value by one |
| H                                 | H: color hatch positions by hint dot                             |
| Recipe search                     | Filter: other blocks fade                                        |
| Component column                  | The same, for the shown layer. Items open like everywhere else   |

`OrbitCamera` opens with the game's angle, distance and field of view.

## Data

`public/multiblocks/` holds files named by their hash. Versions with the same multiblock share its file.

| File            | Holds                                                                             |
| --------------- | --------------------------------------------------------------------------------- |
| `versions.json` | The index file of each game version                                               |
| Index, `.mpk`   | Names, which items open which multiblock, texture sheets. Loaded with the version |
| Part, `.mpk`    | One multiblock. Loaded when its tab opens                                         |
| Sheet, `.webp`  | 256 textures, shared by all multiblocks. A tab loads the sheets it uses           |

`src/lib/multiblocks/format.ts` describes every field. A part consists of:

- **Quads and models.** The exact shapes, textures and shading that the game draws for a block, each stored once.
- **Palette.** The different pairs of block and model.
- **Grids.** Palette entries of all positions as runs of equal values, and separately what each position accepts.
- **Layers.** For each slider, the positions it changes and their entries for every value. Where a slider changes the
  shape, such as a tier that adds height, the sliders whose blocks move get layers for each of its values.

A set channel decides about its blocks. A channel that is not set follows the tier.

## Drawing

- `Structure` works out the blocks for the slider values, and lists the faces that can be seen. Faces against solid
  blocks are left out, and so are faces between two glass blocks of one kind.
- `StructureRenderer` draws all faces of a kind with one WebGL2 call. A face is 8 bytes: its position and its quad.
- Moving the camera changes one matrix. Frames are drawn only when something changes or a texture moves.
- See-through faces are sorted from back to front.

## Exporting

```sh
npm run export:multiblocks -- 2.9.3
npm run export:multiblocks -- 2.9.3 "Electric Blast Furnace"
```

The [rules for exports](exporting.md#rules) apply. Without names it takes those in `tools/multiblocks/sample.json`, and
`--all` takes every multiblock. It has two steps:

1. The game builds each multiblock in the mod's own preview world. `BrowserMultiblockCapture` records the blocks for
   every value of every slider, and for pairs of sliders that influence each other. It also photographs the game's tab.
2. `tools/multiblocks/` packs the recording into `public/multiblocks/`. It rebuilds every recorded setting from the
   packed data and compares the blocks.

`.export-work/runs/<version>/multiblocks/` keeps the recording:

| File          | Holds                                                                                   |
| ------------- | --------------------------------------------------------------------------------------- |
| `report.json` | For each multiblock, settings that differ from the game and blocks with special drawing |
| `pictures/`   | The game's tab, as it opens and with H, to compare with the app                         |
| `survey.json` | Size and sliders of every multiblock, for a run with names                              |
