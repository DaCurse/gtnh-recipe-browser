# NEI tab checklist

Use this release checklist for the native NEI handlers published in GTNH 2.9.0-RC-2, 2.9.0, and 2.9.1. Capture handler icons, geometry, and metadata in the disposable NESQL export. Compare representative pages against NEI before activating a new pack.

| Tab                          | Export checklist                                                                                                       | Browser checklist                                                                                                 |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Mob Info                     | Exporter uses NEI's finalized tables, including conditional drops and tooltip text.                                    | Check conditional drop tooltips and drop chances.                                                                 |
| Infernal Drops               | Configured pools and tier odds implemented. Capture NEI's exact Ender IO mob-container matches.                        | Check the Mob Info shortcut and eligible container usages.                                                        |
| Tinkers' Casting Table       | Read live casting recipes. Retain casts, outputs, fluid amounts, cast consumption and cooling time.                    | Match table icon, cast slot, fluid region and output. Check item and fluid lookups.                               |
| Tinkers' Smeltery Melting    | Read live melting recipes, output fluid volumes, input alternatives and temperatures.                                  | Match melting handler icon, ingredient slot, tank and temperature. Check molten-fluid Recipes.                    |
| Alchemic Chemistry Set       | Read the Blood Magic alchemy handler. Capture reagent slots, orb tier and LP.                                          | Match handler icon and reagent geometry. Check orb and ingredient Usages.                                         |
| Calcinator                   | Read ReagentRegistry.itemToReagentMap and preserve the reagent stack, amount and matching container NBT.               | Match handler icon and actual ingredient/output locations.                                                        |
| Blood Altar Crafting         | Capture altar inputs, outputs, minimum tier, LP and consumption rates.                                                 | Match altar icon and handler layout. Check tier metadata and exact output identity.                               |
| Shaped Orb Crafting          | Extract the native shaped recipe, including empty slots, alternatives and orb requirements.                            | Match the shaped grid and catalyst. Check recipes with multiple valid orbs.                                       |
| GT Material Tools            | Capture the native NEI Custom Diagram scenes and exact directional matcher. Retain tool NBT variants and icons.        | Render through the shared diagram renderer. Check variant matching and native labels.                             |
| GT Material Parts            | Capture native scenes, grouped parts and exact directional matcher. Retain every referenced item/fluid.                | Render through the shared diagram renderer. Check categories and related materials.                               |
| Botania Mana Pool            | Capture conversion inputs, outputs and mana costs or restrictions.                                                     | Match the pool handler's icon, slots and mana indicator.                                                          |
| Botania Petal Apothecary     | Capture petal recipes, water/seed requirements and ingredient alternatives.                                            | Match the apothecary layout and tooltip requirements.                                                             |
| Botania Runic Altar          | Capture ordered display slots, mana cost, catalysts and outputs.                                                       | Match altar layout and distinguish catalysts from consumed items.                                                 |
| Botania Pure Daisy           | Import all six native conversions and retain exact input alternatives, including placed Water.                         | Check the conversion panel and placed Water usages.                                                               |
| Botania Elven Trade          | Capture multiset inputs and the output exposed by the pinned handlers.                                                 | Match portal layout and check each trade direction.                                                               |
| Botania Brewery              | Capture recipe inputs, vessel variants, mana and resulting brew NBT.                                                   | Match brewery icon and vessel placement.                                                                          |
| Botania Floating Flowers     | Query the native handler per floating special flower. It builds the recipe from the flower NBT on demand.              | Check both directions and preserve the flower's NBT through the conversion.                                       |
| Lexica Botania               | Export item-to-entry mappings and displayed recipe references from the lexicon handler.                                | Show the lexicon entry and its recipe links.                                                                      |
| Thaumcraft Crucible Crafting | Audit existing NESQL crucible recipes against the native handler. Preserve catalyst alternatives, aspects and amounts. | Use the native Crucible icon and show required aspects in handler order. Avoid duplicating the ordinary category. |

Use the actual in-game labels and explanation text. For each new handler, verify
Recipes and Usages independently, including native catalyst behavior. Check
desktop and mobile layouts and run the full pack verification before activation.

The export captures these handlers itself; there is no separate step. The Petal Apothecary and Runic Altar append a
finishing ingredient in the center slot. The capture records that slot separately, so conversion can treat the renamed
"Any Seed" display stack as a requirement. Mana Infusion exposes alchemy and conjuration catalyst blocks through NEI's
other slots and includes them in its Usages.

When Forge links an input block to a registered fluid, the fluid opens the same Usages record. The slot keeps the block,
and its tooltip says that it needs to be placed.

TConstruct 1.14.118 (RC2) and 1.14.123 expose casting and melting tanks through
cached recipe draw elements. TConstruct 1.14.124 exposes them as NEI positioned
stacks. The collector normalizes both APIs to the same fluid identity, amount
and bounds.

`python tools/machine-ui-export/native-overlays.py --mods <pinned-client-mods>` regenerates Botania's mana bar. All other
backgrounds are in the captured atlas, described in [`machine-recipe-ui.md`](machine-recipe-ui.md#captured-nei-pages).

## Comparing a dataset with NEI

Every export writes `nei-reference.json`: the tabs NEI opened for each sample in
`tests/browser/nei-parity-samples.json`, in both directions, in the same game session that produced the dataset. The
order of handlers with equal priority is settled in the export, so later exports of a release agree with it.

Serve the staged dataset with `npm run dev:nei` or `npm run dev:nei:293`, then compare it:

```sh
npm run test:nei-parity -- <app-url> <playwright-module> \
  .export-work/runs/<version>/export/nei-reference.json <screenshot-dir> --all-tabs
```

The check compares names, order and the first tab of each list. App-only tabs, such as Quests, don't count. It saves
desktop and 390px screenshots of the first page of every tab. `results.json` gives the position of each image.

### Looking at each page

Matching tab names say nothing about how a page looks. A page's drawing is written by hand, once per tab, so every new
tab needs one look next to the game. Every export takes pictures of the first, middle and last page of each NEI tab,
and names the tabs nobody has compared yet:

```sh
npm run nei:review -- <version>
```

A tab is listed when it is new, or when its size, texture or drawing class changed. For each listed tab:

1. Put the game's pictures next to the browser's version of the same page. The last argument picks tabs by name or
   class; without it, all of them are compared, in under two minutes.

   ```sh
   npm run test:nei-pages -- <app-url> <playwright-module> \
     .export-work/runs/<version>/export <output-dir> 'Bee Produce|Loot Bag'
   ```

2. Look at every image at full size. Compare the slots, items, amounts, fluid levels, arrows, lines, text and where
   text wraps. Overlapping text, a missing arrow or an empty slot is a bug even when all items are right. The game's
   pictures use NEI's light theme and the browser uses the pack's dark one, so colors differ.
3. Fix the page in `src/lib/special/nativePages.ts`, or in the capture when the data is missing. Compare again.
4. Run `npm run nei:review -- <version> --save`. It keeps the game's pictures in `docs/nei-reference`, once per
   distinct picture, and marks the tabs as compared. Commit them with the fix.

`npm run export -- <version> --activate` refuses to publish a dataset while tabs are listed.

`npm run ui:nei-parity -- --instance <client-instance> --output <fresh-directory>` takes screenshots of the real NEI
window for the same samples. It is only needed to check how a page looks after a handler changed.

`cd tests && python -m unittest test_nei_export` checks the projection of captured pages.
`tests/nei-layouts.test.ts` checks slots, tanks and words of the converted pages against captured pages in
`tests/fixtures/nei-layouts-v1`.

### Results

Compared on 2026-12-22. Every list matches NEI: the same tabs, in the same order, with the same first tab. The numbers are
tabs per list.

The browser adds one tab to Sulfuric Acid's usages: Bottler. NEI opens Forestry's pages for a fluid in a tank or a filled cell,
but not for its own fluid icon, which the capture asks about. The browser has one page per fluid, so it lists both.

| Sample                                      | 2.9.2 Recipes | 2.9.2 Usages | 2.9.3 Recipes | 2.9.3 Usages |
| ------------------------------------------- | ------------: | -----------: | ------------: | -----------: |
| Steel Ingot                                 |            17 |           27 |            17 |           27 |
| CropsNH seed with a growth requirement      |             9 |            7 |             9 |            7 |
| CropsNH seed with a block-below requirement |             9 |            5 |             9 |            5 |
| Copper Ore                                  |             9 |           14 |             9 |           14 |
| Sulfuric Acid                               |            12 |           19 |            12 |           19 |
| Basic Macerator                             |             2 |            5 |             2 |            5 |
| Manasteel Ingot                             |            11 |           19 |            11 |           19 |
| Blank Slate                                 |             5 |            9 |             5 |            9 |
| Iron Pickaxe Head                           |             2 |            3 |             2 |            3 |
| Rotten Flesh                                |            14 |           28 |            14 |           28 |
| Loot Bag                                    |             1 |            2 |             1 |            2 |
| Programmed Circuit 1                        |             1 |           52 |             1 |           52 |

Known differences inside pages:

- Items Containing Aspect: NEI fills one page with every item the player scanned. The dataset has one entry per item.
  On Usages, where NEI has no such tab, an item's own aspects are an app-only tab.
- Generator fuels: NEI draws the fluid, and the dataset stores the filled cell. The page shows the cell.

### Pages without a native capture

- Infernal Drops: the handler has one fixed page, opens it only for the Usages of a mob that can be infernal, and has no
  list of all pages. The export reads the same drop tables, and `InfernalDropsLayout.svelte` follows the handler's
  source.
- Botania Floating Flowers: NEI answers only for one exact flower at a time and has no list of all pages. The export
  asks for every floating flower. The page has no artwork besides its slots.
- Multiblock Structure: both handlers draw a 3D scene that needs an open recipe window, so the pages have no background.
