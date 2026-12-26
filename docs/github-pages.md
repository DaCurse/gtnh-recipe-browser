# GitHub Pages and search engines

The site is at https://dacurse.github.io/gtnh-recipe-browser/.

## Publishing

- The `Publish GitHub Pages` workflow builds and deploys every push to `master`. You can also run it from Actions.
- Repository Settings > Pages must use **GitHub Actions** as its source.
- [Analytics and feedback](analytics-and-feedback.md) are off unless the repository sets their Actions variables.

Before and after a release:

- `npm run quality`
- `npm run smoke:deploy -- https://dacurse.github.io/gtnh-recipe-browser/`
- In a browser: fonts, icons, links with parameters, worker requests, service worker scope and an offline refresh

## Addresses

- Vite uses a relative base, so everything works under `/gtnh-recipe-browser/`. The service worker covers that path.
- The root is the landing page. It links to `?page=items` and `?page=finder`. Item and search links open the item list.
- Offline, the service worker answers these addresses. `sitemap.xml`, `robots.txt` and Google's verification page always
  come from the network.
- The old Netlify address redirects here (`netlify.toml`).

## Search engines

- The first HTML already has the landing page's text, links, title, description, social preview and WebApplication data.
- The root is the canonical address of the app. [Topic pages](topic-pages.md) have addresses of their own.
- `npm run topics:build` writes the sitemap with the root, the glossary and all topic pages.
- Submit https://dacurse.github.io/gtnh-recipe-browser/sitemap.xml in Google Search Console, with a URL-prefix property
  for the site's address. This needs the owner's account. Crawlers look for `robots.txt` at the root of the domain, so
  the sitemap needs this step to be found.
