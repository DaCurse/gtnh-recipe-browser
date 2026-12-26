# Startup performance

What is stored and when it is used is in [Architecture](architecture.md#storage-in-the-browser). This page is about
keeping it fast.

## Goals

- A start with prepared data, and a stored item's details, skip the compressed startup pages.
- The version index and app update get [150 ms](architecture.md#startup-with-stored-data).
- An item's page stays on screen while its details load. A tab the user picked lists what has arrived.
- Fast browsing matters more than a smaller download.
- Large files that only some features need, such as the block colors, load with the first use. The build fails when the
  first load asks for the colors.
- Item icons keep their full size. The small header image is optimized on its own.
- When retiring old datasets, keep the worker takeover and the version migration.

## Measuring

```sh
npm run test:browser -- cached-startup item-loading startup-responsiveness
```

- Use a production build.
- Measure a first start, a prepared start and an immediate navigation separately.
- Test offline and a stalled version index with the real service worker.
- State the window size, CPU slowdown, storage state and network.
- Look at bytes, script time and garbage collection.
- Quote Lighthouse from a fresh run. Check keyboard, focus and contrast by hand.

## The first picture

- The build renders `StartupShell.svelte` into the HTML, from the real header and landing page with empty data, so the
  layout stays put when the app takes over.
- Links to a tool hide the landing page before the app starts. All pages share the header's height.
- Both Minecraft fonts are preloaded with the same CORS mode that the CSS uses.
- Finder and Questbook code loads when opened, in an area of fixed size.
- The build's temporary server has file watching off and a cache of its own, which keeps export folders out of it.
