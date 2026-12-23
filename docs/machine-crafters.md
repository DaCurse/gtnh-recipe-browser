# Machine crafters

`machine-crafters.json` lists every machine that can run each recipe type.

## Why it exists

The upstream processor's `singleblocks` has one machine per voltage tier, which is enough for a recipe icon only:

- A later machine of the same tier replaces the earlier one (`sb[tier] = i` in `PackPreProcessor.CalculateMachines`).
  In the 2.9.0 Furnace category, microwaves replaced electric furnaces and ovens.
- The old decoder dropped empty tiers before counting, so categories that start at HV or have gaps got wrong limits. Each
  machine now keeps its own `maxVoltageTier`.

## How it is made

`tools/data-export/machine-crafters.py` reads every `RECIPE_TYPE_ITEM` row of the game export. The export command runs
it before building the dataset.

- It keeps all GregTech catalysts with their exact item and NBT IDs, once per category.
- A machine's tier comes from its **Voltage IN** line. Other lines, such as Voltage OUT, don't count.
- Deprecated catalysts are left out, as in the processor.

`pack` and `verify-pack` also take `--machine-crafters <file>`. The file is part of the dataset's revision hash.

## How it is used

- Machines missing from the processor's list go into `additionalCrafters` with their role and voltage limit. The
  display list stays as it was.
- Shared helpers give the full list of valid machines, and a machine's usages use it too.
- `verify-pack` compares every catalyst and tier with the encoded recipe types.
- On a machine's own page, recipe cards show that machine if it can run the recipe. The chooser has every family and tier.

Tests cover machines of the same tier, voltage limits, file checks, source parsing, the shown machine, and offline reloads for electric
furnaces and ovens.
