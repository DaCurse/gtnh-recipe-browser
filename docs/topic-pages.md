# Topic pages

Search engines and visitors get a page of its own for each material, machine, multiblock, chemical and component, such
as `materials/steel/`. It shows an item of the app, and the app takes over once it has loaded.

| Part                            | Does                                                                         |
| ------------------------------- | ---------------------------------------------------------------------------- |
| `tools/topic-pages/`            | Chooses the topics (`topics.ts`), keeps their addresses and writes the pages |
| `slugs.tsv`                     | Every address that was ever given out. `npm run topics` updates it           |
| `src/lib/topics/`               | The text of a topic, and the switch from the page to the app                 |
| `npm run topics:sample`         | Writes 25 pages into a folder that has the built app                         |
| `tests/browser/topic-pages.mjs` | Checks the switch                                                            |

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
