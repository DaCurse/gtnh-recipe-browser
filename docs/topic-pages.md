# Topic pages

Search engines and visitors get a page of its own for each material, machine, multiblock, chemical and component, such
as `materials/steel/`. It shows an item of the app, and the app takes over once it has loaded.

| Part                            | Does                                                                         |
| ------------------------------- | ---------------------------------------------------------------------------- |
| `tools/topic-pages/`            | Chooses the topics (`topics.ts`), keeps their addresses and writes the pages |
| `slugs.tsv`                     | Every address that was ever given out. `npm run topics` updates it           |
| `src/lib/topics/`               | The text of a topic, and the switch from the page to the app                 |
| `exceptions.ts`                 | Topics to leave out or add by hand                                           |
| `npm run topics:build`          | Writes all pages, the glossary and the sitemap into `dist/`                  |
| `tests/browser/topic-pages.mjs` | Checks the switch                                                            |

## Changing what gets a page

1. Change a rule in `topics.ts`, or name a single topic or item in `exceptions.ts`.
2. Run `npm run topics` and look at the changes of `slugs.tsv`. It is in Git, so that addresses never change.
3. Look at some pages: `npm run build`, then `npm run topics:build -- dist materials/steel machines/assembler` and
   `npx vite preview`.

What a page says is in `pages.ts`. A topic that is gone keeps a short page that names its last version.

### Models with one name

The game has old and new models of many multiblocks with the same name, and mods have different things of one name. A
page has them all, but its structure, first recipe, recipe types and address in the app are those of one, `mainItem`:

1. One that is not deprecated. Tooltips say so, and `dataset.ts` reads them.
2. One that something makes. The lowest tiers of the Hydro Pump have no recipe.
3. The first tier of a multiblock. Of components with one name, the one with the most recipes.

Old models are listed as deprecated, with the recipe that trades them in. A multiblock with only deprecated models keeps
its page, which says what replaces it.

## Glossary

`glossary/` links to a list of each group, such as `glossary/materials/`, and `materials/` forwards there. The lists have
the topics with a page of their own. A search field on each opens the item list of the app, which has every item.

## Building

The deploy runs `npm run topics:build` after `npm run build`. The pages are not in Git. It needs Chrome, takes a few
minutes, and `verify.ts` stops the deploy if

- a link, icon or address in the sitemap has no file,
- two pages have the same title, or a page has no text,
- the pages take more than 200 MB, or the service worker lists them. More than 4,000 topics stop it as well.

## Loading

- A page is about 10 KB to download. Styles, scripts, fonts and icon sheets are the files of the app.
- The sheets of the first icons are preloaded. Browsers would ask for them only after the scripts.
- The glossary has no scripts.

## A page

1. `pages.ts` writes the text from the dataset: a summary, the picture of a structure next to a recipe, and sections. It
   is in the Info tab, which is open at first. Each section draws its first recipes with `RecipeCard.svelte`. Their
   slots are links, and a hidden caption says for screen readers and search engines what the recipe takes and makes. The
   other recipes are folded and have only the caption.
2. `capture.ts` opens the item in the built app and copies what it shows, with the first recipes. They are in the HTML
   behind their tab. One running app shows all topics after each other.
3. `render.ts` puts both together, and `trim.ts` writes what repeats only once. Styles, scripts and icon sheets are the
   files of the app.
4. `pictures.ts` draws the multiblocks with the app's 3D renderer, from where the app looks at them first. Link previews
   use the same picture.

## The switch

- `<base href="../../">` lets the app find its files. The `app-address` meta tag says what the page shows, and
  `appAddress()` in `topicPage.ts` tells the rest of the app.
- `takeOver.ts` starts the app behind the page and shows it when the item, its recipes and their icons are ready. What
  the visitor reads stays in place, and so do opened sections.
- A button that is used before that works right after the switch, and a search goes on. A bar under the header shows
  that the app is loading.
- Recipes and Usages have a dot until the visitor opens them. Info and the tab that the page comes with work before
  the app does.
- If the app can't load, the page stays.
- `TopicTab.svelte` puts a working recipe in place of each drawn one when it comes into view, and draws folded recipes
  once they are opened. Before that, they are text.
- The topic's text moves into the app. The Info tab is there until the visitor opens something else, and again when they
  go back. Items that are opened in the app don't have it.
