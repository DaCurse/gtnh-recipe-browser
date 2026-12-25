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
|                                   | Enter: the same for the block in the middle                      |
|                                   | Click or tap a slot that cycles: choose from all its blocks      |
| Sliders for tier, layer, channels | The same, with the same limits. The wheel changes a value by one |
| H                                 | H: color hatch positions by hint dot                             |
| Recipe search                     | Filter: other blocks fade                                        |
| Component column                  | The same, for the shown layer. Items open like everywhere else   |

`OrbitCamera` opens with the game's angle, distance and field of view.

## Data

The multiblocks are parts of their version in the [dataset store](dataset-store.md), so versions share them, and the
offline download has them. `src/lib/multiblocks/format.ts` describes every field.

| Part                      | Holds                                        | Loaded                              |
| ------------------------- | -------------------------------------------- | ----------------------------------- |
| `multiblocks`             | Names, and which items open which multiblock | With the version, about 15 kB       |
| `multiblock-library`      | Everything that multiblocks share            | With the first tab, about 60 kB     |
| `multiblock-structures-N` | About 20 multiblocks                         | With a tab, about 17 kB             |
| `multiblock-textures`     | The first picture of every texture           | With the first tab, about 190 kB    |
| `multiblock-frames`       | All pictures of moving textures              | When one is on screen, about 290 kB |

The library stores each of these once:

- **Shapes.** The faces that the game draws, with their shading.
- **Kinds.** A block with its item, name and textures. Blocks that differ only in their textures share their models.
- **Elements.** What a position accepts.

A structure consists of:

- **Roles.** Positions that are alike for every setting of the sliders share a role.
- **Grids.** For every role its kind, its model and what it accepts. Kind and model are separate, because a slider for
  glass changes the first and leaves the second.
- **Layers.** For each slider, the roles it changes and their numbers for every value. Where a slider moves blocks, the
  sliders after it have layers for each of its values.

A set channel decides about its blocks. A channel that is not set follows the tier.

## Drawing

- `Structure` works out the blocks for the slider values, and lists the faces that can be seen. Faces against solid
  blocks are left out, and so are faces between two glass blocks of one kind.
- `StructureRenderer` draws all faces of a kind with one WebGL2 call. A face is 8 bytes: its position, its shape and its texture.
- Textures are split into groups of 256, the most that every device can hold in one.
- A moving texture stays still until its pictures are there, or if the visitor's system asks for less motion.
- Moving the camera changes one matrix. Frames are drawn only when something changes or a texture moves.
- See-through faces are sorted from back to front.

## Exporting

`npm run export -- <version>` [makes them](exporting.md#steps) in two steps:

1. `multiblocks`: the game builds each multiblock in the mod's own preview world. `BrowserMultiblockCapture` records the
   blocks for every value of every slider, for pairs of sliders that influence each other, and for random settings of
   all sliders.
2. `multiblock-pack`: `tools/multiblocks/` packs the recording. It rebuilds every recorded setting from the packed data
   and compares it. A difference that `tools/multiblocks/known-differences.json` does not list stops the export.

Faces between see-through blocks are recorded for the first setting that has such blocks next to each other.
`index.json` has the format of the recording, which `build.ts` checks.

In `.export-work/runs/<version>/`:

| Path                       | Holds                                                                                           |
| -------------------------- | ----------------------------------------------------------------------------------------------- |
| `report.json`              | Under problems, the settings and blocks that differ from the game                               |
| `multiblocks/pictures/`    | The game's tab for the controllers in `tools/multiblocks/pictures.json`, as it opens and with H |
| `browser/multiblock-*.png` | The same next to the app's                                                                      |

To record only the multiblocks again: `npm run export -- <version> --keep-game --fresh multiblocks`.

## Known differences

- **Mana Pool, Altar of GregoriusT's Blood, Natura Pylon, Mana Pylon:** only the game's own renderer draws these blocks.
  The tab lists them, and their place is empty.
- **Rock Crusher:** the game shows it without blocks, so it has no tab.
- **Hydro Pumps and Hydro Turbines of some tiers:** NEI hides their controllers. The dataset has them, and the tabs of
  their casings show them.
- **Neutron Activator:** its height goes up to 256 in the game, and to 64 here. The levels repeat.
- **Lapotronic Supercapacitor:** the game stops building when the capacitor is too strong for the glass. The tab shows
  that for the first tier, and the whole multiblock for the others. With all three sliders moved, the list of what fits
  can have one line more or less.

## Tried and dropped

Sizes are for all 348 multiblocks of 2.9.3. The chosen format takes about 820 kB, and 2.9.3 after 2.9.2 adds 78 kB.

| Idea                                        | Why                                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------- |
| One file per multiblock, WebP textures      | 5.0 MB                                                                          |
| Models from rules for connected textures    | Saves about 100 kB, but some blocks pick textures by position or follow no rule |
| Textures with palettes                      | The same size as plain pixels once compressed                                   |
| Still pictures only                         | Saves 290 kB, which loads only when needed anyway                               |
| A file for each structure instead of groups | 446 kB instead of 264 kB for the structures                                     |
