# Item search

The item list and both Recipe Finder pickers share one parser, in the worker and in its fallback.

## Syntax

It follows NEI's **extended mode with spaces as AND**, at
[commit `0185cd6`](https://github.com/GTNewHorizons/NotEnoughItems/tree/0185cd64b10ed30af47d09e17d5e6062b09226f5/src/main/java/codechicken/nei).

| Type       | Finds                                   | Color             |
| ---------- | --------------------------------------- | ----------------- |
| `@`        | Mod                                     | Light purple `§d` |
| `$`        | Ore dictionary                          | Aqua `§b`         |
| `#`        | Tooltip, without its repeated name line | Yellow `§e`       |
| `&`        | Identifier                              | Gold `§6`         |
| `~`        | Color of a block, such as `~red`        | Green `§a`        |
| `!` or `-` | Leaves out                              | Blue `§9`         |
| `\|`       | Either side. AND binds tighter          | Gray `§7`         |
| `"..."`    | A phrase. `\"` for a quote              | Gold `§6`         |
| `?`        | One character                           |                   |
| `*`        | One or more characters                  |                   |

From NEI:
[`ItemInfo`](https://github.com/GTNewHorizons/NotEnoughItems/blob/0185cd64b10ed30af47d09e17d5e6062b09226f5/src/main/java/codechicken/nei/api/ItemInfo.java#L162)
(prefixes, colors),
[`SearchTextFormatter`](https://github.com/GTNewHorizons/NotEnoughItems/blob/0185cd64b10ed30af47d09e17d5e6062b09226f5/src/main/java/codechicken/nei/SearchTextFormatter.java)
(other colors),
[`SearchTokenParser`](https://github.com/GTNewHorizons/NotEnoughItems/blob/0185cd64b10ed30af47d09e17d5e6062b09226f5/src/main/java/codechicken/nei/SearchTokenParser.java)
and
[`SearchField`](https://github.com/GTNewHorizons/NotEnoughItems/blob/0185cd64b10ed30af47d09e17d5e6062b09226f5/src/main/java/codechicken/nei/SearchField.java)
(matching). No upstream code is copied, and colors use the app's `fmt-*` classes.

**Different from NEI:**

- Words without a prefix search names, tooltips, variant labels and identifiers. Case, punctuation and accents are
  ignored.
- All words must match the same variant of an item.
- `&` searches exported identifiers. Item numbers differ between game instances.
- Not supported: `%subset`, regular expressions, and the recipe and grouping syntax of Extended+.
- Recipe filters and quest search use plain text.

## Order of results

**Plain words** are sorted by name, in `searchRanking.ts`. The selected sort order breaks ties:

1. The name is the query
2. The name starts with it
3. A later word of the name starts with it
4. Everything else, such as tooltips

A query with any syntax keeps NEI's order.

## Typos

`typoTolerance.ts` runs only when plain words find nothing:

1. It ignores spaces: `redsteel ingot`.
2. It replaces each unknown word with the closest words from names. One typo is allowed in 4–7 letters, two from 8. Two
   swapped letters count as one typo. A plural `s` may be missing.

- A word may match the start of a longer one, so an unfinished last word works.
- Equally close words are ranked: whole words, then the same first letter (`polution` is pollution, not solution), then
  the more common word.
- The word index is built on first use and dropped with the catalog.
- The item list says which words were replaced and dots them in the search box. `catalog_search` reports
  `typo_corrected`.

## Order of items

Items are sorted by their number, then metadata, like NEI. Fluids follow, because their numbers are separate. Unknown
numbers come last. Item families and the order of ore stones stay together.

The numbers are the `order` part of the [dataset store](dataset-store.md):

- The export checks that it belongs to the same game data as the items.
- It also lists the item types that the game [numbers with their metadata](exporting.md#item-numbers).

## Filter

`catalogFilter.ts` lists the filters. Search looks only at what the filter shows, corrections included.

| Filter         | Shows                                                                                |
| -------------- | ------------------------------------------------------------------------------------ |
| Items & blocks | Everything but fluids                                                                |
| Items, Blocks  | Whether the game has a [block](exporting.md#item-numbers) for the item, from `order` |
| Fluids         | Fluids                                                                               |
| Multiblocks    | Controllers, from the `multiblocks` part                                             |

A filter is offered when the version has its data. Its pictures are cropped from the game's icons, listed in
`assets/source/item-filter-icons/provenance.json`.

## Ore dictionary search

- `$` loads the dataset's ingredient groups on first use, reads the `o:` names from them, and stores a second, richer
  search index. Groups without a name are left out.
- Requests share one load. A failed one can be tried again. The index stays in use until the user leaves the catalog.
- Both indexes have their own versioned keys.

## Color search

- `block-colors.json` scores every block icon against the 16 colors. The [export](exporting.md) makes it.
- `blockColorScores.ts` loads it for the first query that names a color and for the first tooltip pinned with Shift. It
  then adds the scores to the search documents. The service worker stores the file, so this also works offline.

## The search box

- `searchSyntax.ts` splits and matches the text. `HighlightedSearchInput.svelte` paints the colors behind a normal text
  field, so selection, undo, phone keyboards and screen readers work as usual.
- Colors update while a phone keyboard is still composing a word.
- While focused, the colors follow the field's scrolling every frame. The callback and listeners end with the field.
- In forced-color mode the normal text is shown instead.
- The syntax guide uses the same parser for its examples and gives focus back when closed.
