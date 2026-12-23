# Which items the browser keeps

ShadowTheAge's processor drops configurable tools and other large item families, and every recipe that makes them. That suits a
calculator, but a browser should have them. So `processing.ts` turns off `ItemBanlist` in the throwaway copy of the processor.
The submodule doesn't change.

## What is kept

- Items used by recipes, ore dictionaries, containers, machines or other exported relations. Not every state NEI knows.
- Their exact IDs, metadata, NBT, icons and recipe directions.

## What is grouped

Grouping affects only browsing. Every item keeps its own page.

- **Same item, different NBT:** one entry with a variant picker.
- **GregTech ores:** the same material and name in different stones is one entry that cycles its icons. The picker names the
  stone, such as Moon or Deepslate.
  - `damage % 1000` is the material. The block (`gt.blockores`, `gt.blockores2` to `7`) and the thousands digit are the stone.
  - Other mods' ores, unknown blocks, hidden natural or small ores and single items stay on their own. Ore dictionaries aren't used.

## What search leaves out

Some NEI pages show items that NEI's own list hides, such as most Applied Energistics facades.

- They keep their icon, tooltip and page, and you can open them from the pages that show them.
- `hideUnlistedGoods` keeps them out of search and the item list, but only if they have no ordinary recipe, container or
  ore dictionary. The list of an item's aspects doesn't count as a recipe, because nearly every item has one.

## Large icon atlases

With more than 65,536 icons, the upstream atlas wraps around. Our patch makes it continue downward, and the pack builder compares samples of
its icons with that atlas. An icon missing from the exporter's `image.zip` stays visibly missing. Never replace it with a guess.
