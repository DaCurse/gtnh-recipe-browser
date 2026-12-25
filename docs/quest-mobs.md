# Mobs in quests

Kill and meeting tasks show their mob as the quest book does: tilted forward, and turning once in 30 seconds.

## What the game does

BetterQuesting draws the mob with `PanelEntityPreview`, in an area 64 GUI pixels high and as wide as the page.

| Rule          | Value                                                                                     |
| ------------- | ----------------------------------------------------------------------------------------- |
| Size          | The hitbox fills half of the area's height or width, rounded down to whole pixels a block |
| Naga          | Half of that                                                                              |
| Tilt          | 15°, or 90° for Wisps                                                                     |
| Data of a mob | A kill task applies its NBT unless it ignores NBT. A meeting task always applies it       |
| Unknown mob   | The registered name, without a picture                                                    |

The light comes from the same side of the mob while it turns, so one recording serves every angle.

## Exporting

1. `tools/questbook/mobs.ts` lists the mobs of all kill and meeting tasks, each once.
2. `BrowserMobCapture` lets BetterQuesting draw each one, and `DrawTap` reads back every corner that the graphics card
   got: place, texture place and lit color. It also keeps the textures and drawing settings.
   Models that move into their pose are drawn until they stand still.
3. The recorder draws each mob again from another side, and lists a mob whose shape differs as a problem.
4. The `quest-mobs` step (`tools/questbook/mobPack.ts`) joins the corners to quads and packs them. A mob that needs a
   drawing setting which the app lacks is a problem in `report.json`, and its task keeps the portrait.
5. The `browser` step draws every mob from that other side and compares it with the game's picture in
   `export/quest-mob-pictures/`. `browser/quest-mob-*.png` has the game on the left and the app on the right.

## Data

`src/lib/questbook/mobFormat.ts` has the types.

| Part               | Holds                                                                                |
| ------------------ | ------------------------------------------------------------------------------------ |
| `quest-mobs`       | The mob of each task, its name in the game, the size of its hitbox and its tilt      |
| `quest-mob:<name>` | One mob: textures, corners and the settings of each draw. NBT adds a hash to the key |

The app reads them when a quest with such a task is open. The offline download has them all.

## Showing

- `mobView.ts` places the mob with the game's formula, and `mobRenderer.ts` repeats the game's draws with WebGL. All mobs
  of a page share one graphics context.
- With reduced motion the mob stands still, turned 30° to the side. A mob that is scrolled out of view rests.
- Versions without models, and browsers without WebGL 2, show the portrait from Mob Info.
