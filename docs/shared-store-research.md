# Smaller datasets: research and proposal

An experiment. The live app and the published datasets are unchanged. Sizes are in MB (1,000,000 bytes), measured on the
six published versions unless marked _estimate_.

## Result

One version's data shrinks from 69 MB to 13 MB, and a new version adds about 4.5 MB of data instead of 25–49 MB. Every
record comes back identical.

| Six versions, or 2.9.3         | Today | A: data store | B: A and one picture per moving item | C: B and icon packs |
| ------------------------------ | ----- | ------------- | ------------------------------------ | ------------------- |
| Published site ¹               | 426   | 197           | 159                                  | 125                 |
| Added per version, average ¹   | 62    | 22            | 14                                   | 12                  |
| Versions until GitHub's 1 GB   | 9     | 35            | 60                                   | 73                  |
| First start                    | 13.2  | 3.2           | 3.2                                  | 3.2                 |
| Item page: details and recipes | 2.6   | 0.1           | 0.1                                  | 0.1                 |
| Icons of six recipes           | 0.9   | 0.9           | 0.9                                  | 0.2                 |
| Full offline download ²        | 146   | 90            | 77                                   | 53                  |
| Update from 2.9.2 to 2.9.3     | 42    | 21            | 11                                   | 9                   |

¹ Includes 25 MB saved on quests and recipe chains. That compression is measured, but the prototype doesn't read them yet.

² For the newest version at the time of the move. Each later release builds on it and needs more: a simulated next one
needs 66 MB instead of 53 with C.

**Recommendation:** B, and move generated data out of Git. Leave icon packs for later, because they are slower on phones.

## How the data store works

1. **Columns.** All names are stored together, then all amounts, and so on. Similar values compress much better.
2. **Numbers for items.** A list shared by all 2.9 versions numbers every item once. New versions append to it.
3. **Built on older versions.** Each part is compressed against the same part of an older version, so only differences
   take space. A part needs at most two older ones. The move starts with the newest version and builds the older ones on
   it, so the version most people open is complete and smallest.
4. **Few files.** Each version has one data file. The app reads only the byte ranges it needs and checks each by SHA-256.
5. **Nothing stored twice.** Search masks, tooltip IDs and list hashes are computed again from the rest.
6. **Calculated IDs.** Most recipe and NEI page IDs are hashes of their own contents. The app calculates 148,282 of 325,694
   recipe IDs and 82,974 of 89,336 page IDs again. The rest stay stored: some depend on ore dictionary members or NBT that a
   recipe file doesn't hold.
7. **Similar records together.** Records are stored next to similar ones and sorted back when read.

## One picture per moving item

The app shows still icons, but the exporter catches moving items at a random moment. The same item then gets a new picture
in every version, and rotating items are sometimes caught edge-on:

![Seven items in five exports](shared-store-animated-icons.png)

A fixed moment is agreed. It makes versions consistent and saves space.

### In the published versions

The prototype already does this. For each moving item, it takes the captures from all versions as moments and keeps the
newest, unless another shows clearly more of the item. 18,906 items now share pictures.

- **Redrawn items keep their own picture.** Captures of a moving item all differ by similar amounts. A redrawn item has
  groups that are much further apart, and pictures are shared only within a group.
- **Every picture is a real capture of that item,** but it can come from another version.

The largest change for each of 70 kinds of item, with today's picture on the left and the shared one on the right:

![Pictures before and after](shared-store-still-icons.png)

### In the exporter

Draw every item at the same eight moments, in the renderer's `render(job)` step. Keep the first, unless another shows
clearly more of the item. Shimmering items then always use the first moment, and rotating ones get a readable angle.

- One moment alone would also do: at a random one, about 0.6% of 14,731 moving items show less than 60% of their best
  visible area. Most are Transcendent Metal parts, nanites and mob souls.
- To check first: whether the exporter can hold every kind of motion still (glint, rotation, moving textures).
- The first export with fixed moments changes the picture of every moving item once more. Exporting all versions again
  avoids that.

## Tinted textures

Many fluids are one pale texture in different colors: one texture covers 510 of 976 opaque fluids, and three cover 748. The
tint is only exact for part of them, because the game rounds colors twice and catches moving fluids at different moments.

It saves little, because these icons are already cheap. This is what they cost in the 2.9.0-RC-2 icons, so the most that
tinting could save:

| Icons                        | Count  | WebP sheets, 63.8 MB in total | Icon packs, 39.4 MB in total |
| ---------------------------- | ------ | ----------------------------- | ---------------------------- |
| Exact tints of another icon  | 34,279 | 2.4                           | 1.3                          |
| Fluids and fluid displays    | 2,000  | 1.0                           | 0.5                          |
| Leaves, saplings and grasses | 1,139  | 0.9                           | 0.6                          |
| Cells                        | 1,159  | 0.2                           | 0.1                          |

That is at most 7%, once, and the app would need a second way to draw icons that has to match the game's rounding. Icon
packs already use the idea: they store an icon as the shape of another one with new colors. Most of the space goes to
facades and other blocks, which have different textures instead of different tints.

## Ideas from papers

| Source                                                  | Idea                                               | Result here                                                |
| ------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------- |
| [Dataset versioning][1], [bidirectional deltas][2]      | Choose which version is complete                   | Used: 26 MB less offline for the newest version with C ¹   |
| [Git's packing][3], [Parquet deduplication][4]          | Put similar records next to each other             | Used: 2.7 MB less data                                     |
| [Column compression][5]                                 | Look at what each column really holds              | Used: showed that IDs filled most of the recipe files      |
| [String compression][6], [shared symbols][7]            | One dictionary for all small files                 | 2% gain, not worth another file to load                    |
| [Image sets][8]                                         | Describe each image by its most similar one        | Icon packs already do this                                 |
| [Prolly trees][9], content-based chunks ([FastCDC][10]) | Share identical blocks                             | Weaker than differences between known versions             |
| [Similarity search][11], [learned search][12]           | Find the best file to build on                     | Not needed, since parts have names                         |
| [Map tiles][13], [SQLite over HTTP][14]                 | Compact index, larger reads for neighboring ranges | The index is under 100 KB compressed; pages need two reads |

¹ Without shared pictures. The published total stays the same.

[1]: https://arxiv.org/abs/1505.05211
[2]: https://www.semantic-web-journal.net/system/files/swj2881.pdf
[3]: https://git-scm.com/docs/pack-heuristics
[4]: https://huggingface.co/blog/improve_parquet_dedupe
[5]: https://www.cs.cit.tum.de/fileadmin/w00cfj/dis/papers/btrblocks.pdf
[6]: https://www.vldb.org/pvldb/vol13/p2649-boncz.pdf
[7]: https://arxiv.org/abs/2508.02280
[8]: https://www.cs.uleth.ca/~cheng/papers/dcc2006.pdf
[9]: https://www.dolthub.com/docs/architecture/storage-engine/prolly-tree
[10]: https://www.usenix.org/conference/atc16/technical-sessions/presentation/xia
[11]: https://www.usenix.org/conference/fast19/presentation/zhang
[12]: https://arxiv.org/abs/2202.10584
[13]: https://protomaps.com/blog/pmtiles-v3-layout-compression
[14]: https://phiresky.github.io/blog/2021/hosting-sqlite-databases-on-github-pages/

## Speed

Chrome with a local server, so download time is not included. "Slow" is a processor slowed down four times.

| 2.9.3                       | Today  | Store  | Today, slow | Store, slow |
| --------------------------- | ------ | ------ | ----------- | ----------- |
| Start                       | 495 ms | 163 ms | 1,938 ms    | 657 ms      |
| Item page, median           | 89 ms  | 9 ms   | 357 ms      | 28 ms       |
| Item page, slowest of 15    | 113 ms | 23 ms  | 444 ms      | 83 ms       |
| Memory after start          | 115 MB | 65 MB  |             |             |
| One icon sheet or icon pack | 10 ms  | 19 ms  | 14 ms       | 77 ms       |

An item page calculates IDs only for the recipes it shows. For a whole recipe file it takes about 5 ms.

With icon packs, 200 search results need about 53 packs, which is 4–5 seconds of work for one slow core. Today the same
page downloads 42 sheets: 5.9 MB instead of 1.2 MB.

## Proof

| Check                                                   | Result                                         |
| ------------------------------------------------------- | ---------------------------------------------- |
| Rebuild every shard, compare with its published SHA-256 | All 7,301 shards of six versions identical     |
| Compare the pixels of every icon in use (A)             | All 620,434 icons of six versions identical    |
| Compare shared pictures with the captures (B)           | Every one is a capture of the same item        |
| Decode 2.9.0-RC-2, 2.9.1 and 2.9.3 in Chrome            | All 2,185 parts and 6,882 icon packs identical |
| Draw an icon pack in Chrome and read it back            | No pixel differs                               |
| Add a version, compare the files of older versions (A)  | Unchanged                                      |

Not tested: Firefox, Safari and real phones. The store needs WebAssembly and byte ranges, which all of them support.

## Candidates

| Rank | Idea                              | Saves on the site | Speed                 | Complexity and risk                          |
| ---- | --------------------------------- | ----------------- | --------------------- | -------------------------------------------- |
| 1    | Data store                        | 203               | Faster everywhere     | New reader, 75 KB decoder; affects all loads |
| 2    | One picture per moving item       | 38                | Same                  | Small here; the exporter part is untested    |
| 3    | Quests and recipe chains in 1     | 25                | Not measured          | Small, once 1 exists                         |
| 4    | Generated data outside Git        | 0                 | Same                  | Changes publishing; the repository shrinks   |
| 5    | Icon packs                        | 34 after 2        | Slower on phones      | Our own picture format, about 560 lines      |
| 6    | One long compressed file per kind | ~185 _(estimate)_ | Slow for single items | Simple, but reads too much for one page      |

### Tried and dropped

| Idea                                     | Why                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------- |
| zstd or Brotli built into browsers       | Not available to scripts in every browser                           |
| Shared dictionaries over HTTP            | No Safari, and GitHub Pages can't send the headers                  |
| JPEG XL icons                            | 1.5 times larger than WebP here, and missing in some browsers       |
| WebP sheets sorted by shape              | No gain                                                             |
| Facades predicted from their blocks      | 0.5% gain                                                           |
| Trained statistics for the icon packs    | 3–4% gain, and every reader would need the table                    |
| Always keep the newest version complete  | Every release rewrites the previous one and adds a full copy to Git |
| Drawing icons from a texture and a tint  | Saves 7% at most, see above                                         |
| One picture for all moving items, always | Also replaced redrawn items, such as the 360k Sp Coolant Cell       |

## Repository

Git keeps every file ever committed. Today that is 2.3 GB, of which 2.28 GB is generated data. Smaller datasets slow the
growth, but only two steps make the repository slim:

1. **Store generated data as GitHub release files.** The publishing workflow downloads them into the site. Releases allow
   2 GiB per file and have no total limit. _Not tried yet._
2. **Remove old data from the history.** About 50 MB would remain _(estimate)_. This rewrites every commit, so all clones
   and open branches must be made again.

## Migration

1. Add the reader next to today's. Publish both formats for the default version and compare them in the browser tests.
2. Move startup, item pages, recipes, search and offline downloads to the store. Keep using WebP icon sheets.
3. Convert the versions newest first, with quests and recipe chains, and share pictures of moving items.
4. Keep today's files of the default version for one more release, so older copies of the app can still update. Installed
   datasets keep working until the visitor updates them. Links name a version, so they stay the same.
5. Remove the old files, then move generated data out of Git.

- **New version:** the export builds one more data file. Older files stay as they are, once the choice of shared pictures is
  saved: the prototype chooses again for the whole line, which can change published files.
- **Rebuilt version:** it and the later versions on its line are built again. All six versions take a few minutes.
- **Deleting a download:** parts are counted by hash, as today, so shared parts stay and sizes are exact.

## Decisions

1. **New format:** switch the site to B?
2. **Git:** later, move generated data to release files and remove it from the history?

## Try it

```sh
npx tsx tools/shared-store/build.ts .export-work/store 2.8.0 2.9.3,2.9.2,2.9.1,2.9.0,2.9.0-RC-2
npx tsx tools/shared-store/verify.ts .export-work/store 2.9.3
npx tsx tools/shared-store/build.ts .export-work/store-stills --stills=.export-work/store 2.9.3,2.9.2,2.9.1,2.9.0,2.9.0-RC-2
node tools/shared-store/browser/run.mjs .export-work/store verify 2.9.3
node tools/shared-store/browser/run.mjs .export-work/store speed 2.9.3 4
```
