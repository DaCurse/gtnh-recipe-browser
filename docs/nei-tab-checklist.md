# Comparing tabs with NEI

Every export records which tabs NEI opens for the samples in `tests/browser/nei-parity-samples.json`, in both directions
and in the same game session as the data. Its last step compares the dataset with them in a browser. To repeat only
that:

```sh
npm run export:check -- <version> [tab or class pattern]
```

It fails when:

- A list has other tabs, another order or another first tab
- A page is missing or has an unknown item
- A page lacks text that the game prints, prints text the game doesn't, or draws text over other text

`tests/browser/nei-known-differences.json` lists the accepted differences, and `nei-known-differences-2.8.json` what else
is different in GTNH 2.8. `--accept` adds to the one for that version. Fixing the page is
better, and never accept one without looking at the pictures.

## Looking at each page

Every new tab needs one look next to the game. This lists the tabs that are new, or whose size, texture or drawing class
changed:

```sh
npm run nei:review -- <version>
```

For each of them:

1. Open its pictures in `.export-work/runs/<version>/browser`: the first, middle and last page, with the game on the
   left. `results.json` says which file shows which tab.
2. Look at every picture at full size. Compare slots, items, amounts, fluid levels, arrows, lines, text and line breaks.
   Overlapping text, a missing arrow or an empty slot is a bug even when all items are right. Colors differ, because the
   game's pictures use the light theme.
3. Fix the page in `src/lib/special/nativePages.ts`, or the capture if data is missing. Check again.
4. Run `npm run nei:review -- <version> --save`, and commit the pictures in `tests/nei-reference` with the fix. Don't
   save a tab you haven't looked at.

`--activate` refuses a dataset while tabs are listed.

Two more tests run without the game: `npm run test:python` for captured pages, and `tests/nei-layouts.test.ts` for
slots, tanks and words against `tests/fixtures/nei-layouts-v1`.

## Known differences

- **Sulfuric Acid's usages** have one more tab, Bottler. NEI opens Forestry's pages for a fluid in a tank or a cell, but
  not for its fluid icon. The browser has one page per fluid, so it lists both.
- **Items Containing Aspect:** NEI fills one page with everything the player scanned. The dataset has one entry per
  item. On Usages, where NEI has no such tab, an item's own aspects are a tab of the app.
- **Naquadah reactor fuels in 2.9.0-RC-2:** the game says EU/L for items that burn whole. The page says EU/item, like
  later versions.
- **Generator fuels:** NEI draws the fluid, the page draws the filled cell that the dataset has.

## Pages with a special capture

- **Infernal Drops:** the handler has one fixed page. The export reads the same drop tables, and
  `InfernalDropsLayout.svelte` follows the handler's source. It opens only for Usages of mobs that can be infernal.
- **Botania Floating Flowers:** NEI answers for one exact flower at a time, so the export asks for each. The page is
  only slots.
- **Multiblock Structure:** both handlers draw a 3D scene that needs an open recipe window, so the capture of empty
  pages skips them. [Multiblock Structure](multiblocks.md) explains the tab and how its export is checked.

## Capture notes

- **Petal Apothecary and Runic Altar** add a finishing ingredient in the center. It is recorded separately, so the
  renamed "Any Seed" stack counts as a requirement.
- **Mana Infusion** has its alchemy and conjuration blocks in NEI's other slots. They count as Usages.
- **Blocks of a fluid:** the fluid opens the same Usages page. The slot keeps the block, and its tooltip says to place
  it.
- **Botania's mana bar** is made by `python tools/ui-art/native-overlays.py --mods <client-mods>`. The other backgrounds
  are [captured](machine-recipe-ui.md#captured-nei-pages).
