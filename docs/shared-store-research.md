# Smaller datasets: research and proposal

An experiment. The live app and the published datasets are unchanged. Sizes are in MB (1,000,000 bytes), measured on the
six published versions unless marked _estimate_.

## Result

One version's data shrinks from 69 MB to 20 MB, and a new version adds 5 MB of data instead of 25–49 MB. Every record
comes back identical.

| Six versions, or 2.9.3         | Today | A: data store | B: A and one picture per moving item | C: B and icon packs |
| ------------------------------ | ----- | ------------- | ------------------------------------ | ------------------- |
| Published site ¹               | 426   | 207           | 173                                  | 135                 |
| Added per version, average ¹   | 62    | 23            | 14                                   | 12                  |
| Versions until GitHub's 1 GB   | 9     | 34            | 57                                   | 69                  |
| First start                    | 13.2  | 3.7           | 3.7                                  | 3.7                 |
| Item page: details and recipes | 2.6   | 0.1           | 0.1                                  | 0.1                 |
| Icons of six recipes           | 0.9   | 0.9           | 0.9                                  | 0.2                 |
| Full offline download          | 146   | 97            | 97–109 _(estimate)_                  | 72                  |
| Update from 2.9.2 to 2.9.3     | 42    | 22            | 11                                   | 9                   |

¹ Includes 25 MB saved on quests and recipe chains. That compression is measured, but the prototype doesn't read them yet.

**Recommendation:** B, and move generated data out of Git. Leave icon packs for later, because they are slower on phones.

## How the data store works

1. **Columns.** All names are stored together, then all amounts, and so on. Similar values compress much better.
2. **Numbers for items.** A list shared by all 2.9 versions numbers every item once. New versions append to it.
3. **Built on older versions.** Each part is compressed against the same part of an older version, so only differences
   take space. A part needs at most two older ones.
4. **Few files.** Each version has one data file. The app reads only the byte ranges it needs and checks each by SHA-256.
5. **Nothing stored twice.** Search masks, tooltip IDs and list hashes are computed again from the rest.

## One picture per moving item

The app shows still icons, but the exporter catches moving items at a random moment. The same item then gets a new picture
in every version, and rotating items are sometimes caught edge-on:

![Seven items in five exports](shared-store-animated-icons.png)

A fixed moment is agreed. It makes versions consistent and saves space.

### In the published versions

The prototype already does this. For each moving item, it takes the captures from all versions as moments and keeps the
first, unless another shows clearly more of the item. 18,906 items now share pictures.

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

## Speed

Chrome with a local server, so download time is not included. "Slow" is a processor slowed down four times.

| 2.9.3                       | Today  | Store  | Today, slow | Store, slow |
| --------------------------- | ------ | ------ | ----------- | ----------- |
| Start                       | 581 ms | 232 ms | 2,063 ms    | 780 ms      |
| Item page, median           | 86 ms  | 13 ms  | 363 ms      | 37 ms       |
| Item page, slowest of 15    | 122 ms | 24 ms  | 453 ms      | 96 ms       |
| Memory after start          | 115 MB | 70 MB  |             |             |
| One icon sheet or icon pack | 9 ms   | 23 ms  | 9 ms        | 89 ms       |

With icon packs, 200 search results need about 53 packs, which is 4–5 seconds of work for one slow core. Today the same
page downloads 42 sheets: 5.9 MB instead of 1.2 MB.

## Proof

| Check                                                   | Result                                         |
| ------------------------------------------------------- | ---------------------------------------------- |
| Rebuild every shard, compare with its published SHA-256 | All 7,301 shards of six versions identical     |
| Compare the pixels of every icon in use (A)             | All 620,434 icons of six versions identical    |
| Compare shared pictures with the captures (B)           | Every one is a capture of the same item        |
| Decode 2.9.1, 2.9.2 and 2.9.3 in Chrome                 | All 2,190 parts and 7,596 icon packs identical |
| Draw an icon pack in Chrome and read it back            | No pixel differs                               |
| Add a version, compare the files of older versions      | Unchanged                                      |

Not tested: Firefox, Safari and real phones. The store needs WebAssembly and byte ranges, which all of them support.

## Candidates

| Rank | Idea                              | Saves on the site | Speed                 | Complexity and risk                          |
| ---- | --------------------------------- | ----------------- | --------------------- | -------------------------------------------- |
| 1    | Data store                        | 193               | Faster everywhere     | New reader, 75 KB decoder; affects all loads |
| 2    | One picture per moving item       | 34                | Same                  | Small here; the exporter part is untested    |
| 3    | Quests and recipe chains in 1     | 25                | Not measured          | Small, once 1 exists                         |
| 4    | Generated data outside Git        | 0                 | Same                  | Changes publishing; the repository shrinks   |
| 5    | Icon packs                        | 38 after 2        | Slower on phones      | Our own picture format, about 560 lines      |
| 6    | One long compressed file per kind | ~185 _(estimate)_ | Slow for single items | Simple, but reads too much for one page      |

### Tried and dropped

| Idea                                       | Why                                                                 |
| ------------------------------------------ | ------------------------------------------------------------------- |
| zstd or Brotli built into browsers         | Not available to scripts in every browser                           |
| Shared dictionaries over HTTP              | No Safari, and GitHub Pages can't send the headers                  |
| JPEG XL icons                              | 1.5 times larger than WebP here, and missing in some browsers       |
| WebP sheets sorted by shape                | No gain                                                             |
| Facades predicted from their blocks        | 0.5% gain                                                           |
| Trained statistics for the icon packs      | 3–4% gain, and every reader would need the table                    |
| Newest version complete, older ones on top | Every release rewrites the previous one and adds a full copy to Git |
| One picture for all moving items, always   | Also replaced redrawn items, such as the 360k Sp Coolant Cell       |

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
3. Convert the other versions, quests and recipe chains, with shared pictures for moving items.
4. Keep today's files of the default version for one more release, so older copies of the app can still update. Installed
   datasets keep working until the visitor updates them. Links name a version, so they stay the same.
5. Remove the old files, then move generated data out of Git.

- **New version:** the export builds one more data file. Older files stay as they are.
- **Rebuilt version:** it and the later versions on its line are built again. All six versions take about 4 minutes.
- **Deleting a download:** parts are counted by hash, as today, so shared parts stay and sizes are exact.

## Decisions

1. **Data store:** adopt it?
2. **Published versions:** share pictures there too, as shown above?
3. **Git:** move generated data to release files, and remove it from the history?
4. **Icon packs:** wait, or accept slower icons on phones to save 38 MB more?

## Try it

```sh
npx tsx tools/shared-store/build.ts .export-work/store 2.8.0 2.9.0-RC-2,2.9.0,2.9.1,2.9.2,2.9.3
npx tsx tools/shared-store/verify.ts .export-work/store 2.9.3
npx tsx tools/shared-store/build.ts .export-work/store-stills --stills=.export-work/store 2.9.0-RC-2,2.9.0,2.9.1,2.9.2,2.9.3
node tools/shared-store/browser/run.mjs .export-work/store verify 2.9.3
node tools/shared-store/browser/run.mjs .export-work/store speed 2.9.3 4
```
