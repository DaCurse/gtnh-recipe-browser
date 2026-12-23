# Startup performance

What is stored and when it is used is in [Architecture](architecture.md#storage-in-the-browser). This page is about keeping it fast.

## Goals

- A start with prepared data reads no compressed startup pages. A stored item's details don't read them again.
- The version index and app update get [150 ms](architecture.md#startup-with-stored-data).
- An item's page stays on screen while its details load. A tab the user picked lists what has arrived.
- A smaller download that makes browsing slower is not an improvement.
- Item icons keep their full size. The small header image is optimized on its own.
- When retiring old datasets, keep the worker takeover, the version migration and the addresses of the remaining files.

## Measuring

```sh
npm run test:browser -- cached-startup item-loading startup-responsiveness
npm run profile:incremental -- <url> <pack-dir> <path of playwright-core> 4
```

- Use a production build.
- Measure a first start, a prepared start and an immediate navigation separately.
- Test offline and a stalled version index with the real service worker, not only with simulated responses.
- State the window size, CPU slowdown, storage state and network. A slowed desktop isn't a real phone.
- Look at script time and garbage collection too, not only at bytes.
- Quote Lighthouse only from a fresh run. Its accessibility score doesn't replace checking keyboard, focus and contrast.

## The first picture

- The build renders `StartupShell.svelte` into the HTML, from the real header and landing page with empty data, so nothing
  moves when the app takes over.
- Links to a tool hide the landing page before the app starts. All pages share the header's height.
- Both Minecraft fonts are preloaded with the same CORS mode that the CSS uses.
- Finder and Questbook code loads when opened, in an area of fixed size.
- The build's temporary server doesn't watch files and has its own cache, so it never scans export folders.
