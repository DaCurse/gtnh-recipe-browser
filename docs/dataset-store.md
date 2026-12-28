# Dataset store

The app reads every version from `public/store/`. Versions share their data and icons, so a new one adds only what
changed.

| File                       | Holds                                                                           |
| -------------------------- | ------------------------------------------------------------------------------- |
| `<dataset-id>.<hash>.json` | One version: its manifest, where each part and icon sheet is, and their SHA-256 |
| `<version>-<hash>.data`    | The parts a version added, one after another. The app reads byte ranges of it   |
| `icons/<sha256>.webp`      | A sheet of icons, 1024px wide                                                   |
| `../versions-v8.json`      | The published versions with their download sizes                                |

Published files never change. Names contain a hash, so a corrected file gets a new address.

Commits before 24 December 2026 come without their datasets, which made up most of the repository. Their version index
names the ones they used.

## Data

- **Parts.** A part holds one logical shard: a group of recipes, the details of 640 items, and so on. `start` and
  `order` are what the item list needs. `chains` is the graph for Recipe Chain, `chances` lists the outputs
  it can't count on, `gains` the recipes that multiply an ingredient, `recycling` those that NEI lists as recycling, and `voltages` the
  voltage tier of each.
  [Multiblocks](multiblocks.md#data) and the
  [mobs](mobs.md#data) have parts of their own, which some versions lack.
- **Lines.** Versions with the same icon size form a line. It numbers every item once, and each version appends its new
  ones.
- **Columns** (`columns.ts`). A part stores all names together, then all amounts, and so on, because similar values
  compress better. Items are stored as their numbers.
- **Built on older versions** (`zstd.ts`). A part can be compressed against the same part of an older version. Reading
  one takes at most two older parts. `start` and `order` are always complete.
- **Calculated again when read.** Most record IDs are hashes of the record (`calculatedIds.ts`). Search masks, tooltip IDs
  and list hashes also follow from the rest.
- **Order** (`recordOrder.ts`). Similar records are stored next to each other and sorted back when read.

## Icons

- A line numbers every different picture once. A version adds sheets with its new pictures and uses the older sheets.
- **Invisible differences don't count.** The game draws the same icon one shade differently in every export. Such an icon
  keeps the picture that the item had before.
- **Moving items share one picture.** Older exports caught them at a random moment. The store keeps one real capture, unless
  the item was redrawn. `stills.ts` tells the two apart by how much the captures differ.

## In the app

- `DatasetRepository` reads the store through `store/storeSource.ts`.
- Outdated data is data from before the store, or of a version that was published again since (`isOutdatedDatasetState`).
  It is deleted when the app opens a version, and offline downloads are downloaded again (`renewal.ts`). An interrupted
  replacement continues on the next visit. `RenewalNotice.svelte` tells the visitor once.
- Stored parts are counted by SHA-256, so versions share them on the device too.
- The version window calls data shared when more than one published version uses it. The rest is a version's own size, which stays the same whatever is on the device.

## Tools

The export builds a version as a pack in `.export-work/runs/<version>/pack`. Staging adds it to the store with
`addVersion.ts` and then checks it. To repeat the check:

```sh
npx tsx tools/shared-store/verify.ts public/store .export-work/runs/<version>/pack
```

This rebuilds every shard, compares its SHA-256 with the pack, and compares all icons.

- A version is appended. Files of older versions stay as they are.
- A change to `tools/shared-store/` applies to versions that are added after it. `--rebuild-store` applies it to all.
- `addRecipeParts.ts` once gave the versions from before December 28, 2026 their `chances`, `gains`, `recycling` and `voltages`, read
  from their own recipes.
- Replacing a version appends the new one. Data of the old one stays while other versions build on it.

To start over without old data, for example after an exporter change:

1. Export every version again with `npm run export -- <version>`.
2. Run `npm run export -- --rebuild-store`. It takes about 15 minutes, compares every version with its export and shows
   the new size.
3. Add `--activate` to make the result public.

Everyone downloads their offline versions again, and the repository grows by the whole store, so do it
only when most of the data is new.

## Tried and dropped

| Idea                                   | Why                                                           |
| -------------------------------------- | ------------------------------------------------------------- |
| Compression built into browsers        | zstd and Brotli aren't available to scripts everywhere        |
| Shared dictionaries over HTTP          | No Safari, and GitHub Pages can't send the headers            |
| JPEG XL icons                          | 1.5 times larger than WebP here, and missing in some browsers |
| Our own icon format                    | Saves another third of the icons, but is slower on phones     |
| Icons drawn from a texture and a tint  | Saves 7% at most and has to match the game's rounding         |
| Content-defined chunks                 | Weaker than differences between known versions                |
| Always keeping the newest one complete | Every release would rewrite the previous one                  |
