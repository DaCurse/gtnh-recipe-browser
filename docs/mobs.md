# Mobs

Quests and Mob Info show mobs as the game draws them: as 3D models that turn, look at the mouse and are lit from the
same side as in the game.

## What the game does

| Rule  | Kill and meeting tasks                                                       | Mob Info                                                                                                                  |
| ----- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Drawn | By `PanelEntityPreview`, 64 GUI pixels high and as wide as the page          | By `MobUtils.renderMobPreview`, in a box of 46 × 52 GUI pixels                                                            |
| Size  | The hitbox fills half of the height or width, in whole pixels a block        | The game measures the drawn mob and fits it into 38 × 40 pixels                                                           |
| Moves | Turns once in 30 seconds, tilted by 15°, or 90° for Wisps                    | Looks at the mouse: the body turns up to 31°, the head twice as far, and both tilt up to 31°. The wheel zooms 75% to 150% |
| Head  | Up to 6° to the side, at random. The app has it straight                     | Looks at the mouse                                                                                                        |
| Light | Turns with the mob                                                           | Stays where it is on the screen                                                                                           |
| Data  | A kill task applies its NBT unless it ignores it. A meeting task always does | The mob as it spawns                                                                                                      |
| Other | The Naga has half the size. An unknown mob is only a name                    | The Snow Guardian changes its armor every second                                                                          |

A few mobs draw nothing in Mob Info, such as swarms, wisps and illusions. Their box is empty, as in the game.

While the game measures a burning mob for Mob Info, it also draws the flame a second time, higher and without turning it.
The app shows one flame.

## Exporting

1. `tools/questbook/mobs.ts` lists the mobs of all kill and meeting tasks, each once. Mob Info has its own list.
2. `BrowserMobCapture` lets the game draw each mob, and `DrawTap` reads back every corner that the graphics card got.
   `MobRecording` keeps place, texture place, color without light, and direction, with the textures and drawing settings.
   Models that move into their pose are drawn until they stand still.
3. The recorder checks its work: a mob of a quest has to look the same from another side, and the light has to follow the
   formula that the app has.
4. A mob of Mob Info is also recorded looking to all sides, as far as it can, and at two places in between.
5. The `mobs` step (`tools/mobs/`) joins the corners to quads and finds the parts that move together, such as a head. It
   fails for a mob whose places in between don't follow from the others.
6. The `browser` step draws every mob and compares it with the game's picture in `export/mob-pictures/`: mobs of quests
   from the other side, and mobs of Mob Info looking ahead and at one place in between. `browser/mob-*.png` has the game on
   the left and the app on the right.

A mob that can't be recorded or packed is a problem in `report.json`. It keeps its picture in Mob Info, and its task shows
that picture if there is one. The export stops if more than a tenth of the mobs fail.

## Data

`src/lib/mobs/mobFormat.ts` has the types.

| Part                | Holds                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------- |
| `quest-mobs`        | The mob of each task, its name in the game, the size of its hitbox, its tilt and model |
| `mob:<name>`        | A model from Mob Info: textures, corners, the settings of each draw, and how it moves  |
| `mob:<name>:<n>`    | The same mob with other armor                                                          |
| `mob:<name>:quest`  | A model that only quests show. NBT adds a hash to the key                              |
| Records of Mob Info | `figure`: the size the game measures and the models, or `portraitPng` without a model  |

A model that several mobs or both screens show is stored once.

A part that moves has eight poses: each is a turn and a way. Everything that turns around an axis follows from its two
ends and the middle, so the app blends the poses into any other one exactly. Horses stop turning their necks at 20°, which
takes six more.

The app loads a model when its mob is on the screen. The offline download has them all.

## Showing

- `mobView.ts` places and lights a mob with the game's formulas, `mobFigure.ts` prepares and poses it, and
  `mobRenderer.ts` repeats the game's draws with WebGL. All mobs of a page share one graphics context, and rest while they are out of view.
- In Mob Info a mob looks ahead until the mouse moves. A finger turns it to the side and scrolls the page up and down, and
  two fingers zoom.
  With the keyboard, arrow keys turn it, plus and minus zoom, and Enter makes it look ahead.
- With reduced motion, mobs in quests stand still, turned 30° to the side, and the Snow Guardian keeps its armor. Mobs in
  Mob Info still look at the mouse.
- Without WebGL 2, `mobPainter.ts` draws the same models with the processor. It draws at most 200 rows, and rests four
  times as long as it draws. [Below](#webgl-and-the-processor) is what both have in common.
- Versions without models show the picture if there is one.

## WebGL and the processor

| Rule                                          | WebGL                               | Processor              | From                                    |
| --------------------------------------------- | ----------------------------------- | ---------------------- | --------------------------------------- |
| Places, directions, texture places and colors | Same                                | Same                   | `mobFigure.ts`                          |
| Light                                         | Per corner                          | Per corner             | `AMBIENT` and `DIFFUSE` in `mobView.ts` |
| The two triangles of a quad                   | Same                                | Same                   | `QUAD_TRIANGLES` in `webgl/openGl.ts`   |
| Tests, blending and hidden sides              | OpenGL's numbers from the recording | The same numbers       | `webgl/openGl.ts`                       |
| Textures                                      | Hard or smooth, as in the game      | Same                   | `smooth` of each draw                   |
| Edges                                         | Smooth                              | Hard, to save time     |                                         |
| Colors between two draws                      | Rounded to 8 bits, as in the game   | Exact, at most 1 apart |                                         |

`tests/mobs.test.ts` checks the rules, and the `mob-info` browser check compares the pictures of both.
