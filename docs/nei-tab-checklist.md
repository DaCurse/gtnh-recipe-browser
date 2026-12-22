# Comparing tabs with NEI

Every export writes `nei-reference.json`: the tabs NEI opened for each sample in
`tests/browser/nei-parity-samples.json`, in both directions, in the same game session that produced the dataset. The
order of handlers with equal priority is settled in the export, so later exports of a release agree with it.

The last step of every export opens the dataset in a browser and compares it with the game. To repeat only that:

```sh
npm run export:check -- <version> [tab or class pattern]
```

It fails when a list has other tabs, another order or another first tab, and when a page is missing, has an unknown
item, lacks text the game prints, prints text the game doesn't, or draws text over other text.
`tests/browser/nei-known-differences.json` lists what differs already. `--accept` adds to it: use it only after
looking at the pictures, and prefer fixing the page.

## Looking at each page

Matching tab names say nothing about how a page looks. A page's drawing is written by hand, once per tab, so every new
tab needs one look next to the game. Every export takes pictures of the first, middle and last page of each NEI tab,
and names the tabs nobody has compared yet:

```sh
npm run nei:review -- <version>
```

A tab is listed when it is new, or when its size, texture or drawing class changed. For each listed tab:

1. Open its pictures in `.export-work/runs/<version>/browser`. The game's page is on the left, the browser's on the
   right. `results.json` says which file shows which tab.
2. Look at every image at full size. Compare the slots, items, amounts, fluid levels, arrows, lines, text and where
   text wraps. Overlapping text, a missing arrow or an empty slot is a bug even when all items are right. The game's
   pictures use NEI's light theme and the browser uses the pack's dark one, so colors differ.
3. Fix the page in `src/lib/special/nativePages.ts`, or in the capture when the data is missing. Check again.
4. Run `npm run nei:review -- <version> --save`. It keeps the game's pictures in `docs/nei-reference`, once per
   distinct picture, and marks the tabs as compared. Commit them with the fix.

`npm run export -- <version> --activate` refuses to publish a dataset while tabs are listed.

`npm run test:python` checks the projection of captured pages.
`tests/nei-layouts.test.ts` checks slots, tanks and words of the converted pages against captured pages in
`tests/fixtures/nei-layouts-v1`.

## Known differences

The browser adds one tab to Sulfuric Acid's usages: Bottler. NEI opens Forestry's pages for a fluid in a tank or a filled cell,
but not for its own fluid icon, which the capture asks about. The browser has one page per fluid, so it lists both.

Inside pages:

- Items Containing Aspect: NEI fills one page with every item the player scanned. The dataset has one entry per item.
  On Usages, where NEI has no such tab, an item's own aspects are an app-only tab.
- Naquadah reactor fuels in 2.9.0-RC-2: the game says EU/L for items that burn whole. The page says EU/item, like the
  later versions.
- Generator fuels: NEI draws the fluid, and the dataset stores the filled cell. The page shows the cell.

## Pages without a native capture

- Infernal Drops: the handler has one fixed page, opens it only for the Usages of a mob that can be infernal, and has no
  list of all pages. The export reads the same drop tables, and `InfernalDropsLayout.svelte` follows the handler's
  source.
- Botania Floating Flowers: NEI answers only for one exact flower at a time and has no list of all pages. The export
  asks for every floating flower. The page has no artwork besides its slots.
- Multiblock Structure: both handlers draw a 3D scene that needs an open recipe window, so the pages have no background.

## Capture notes

- The Petal Apothecary and Runic Altar append a finishing ingredient in the center slot. The capture records that slot
  separately, so conversion can treat the renamed "Any Seed" display stack as a requirement.
- Mana Infusion exposes alchemy and conjuration catalyst blocks through NEI's other slots and includes them in its
  Usages.
- When Forge links an input block to a registered fluid, the fluid opens the same Usages record. The slot keeps the
  block, and its tooltip says that it needs to be placed.
- `python tools/machine-ui-export/native-overlays.py --mods <client-mods>` regenerates Botania's mana bar. All other
  backgrounds are in the captured atlas, described in [`machine-recipe-ui.md`](machine-recipe-ui.md#captured-nei-pages).
