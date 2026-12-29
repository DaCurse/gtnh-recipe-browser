# Repository Guidelines

## Project Structure & Module Organization

- `src/` contains the Svelte 5 + TypeScript application. Reusable UI and data modules live in `src/lib/`; the search worker is in `src/workers/`.
- `tools/pack-builder/` decodes ShadowTheAge format-v5 exports and creates a deterministic dataset. `tools/shared-store/` adds it to the store that all versions share (`docs/dataset-store.md`).
- `tests/` contains Vitest suites, browser interaction checks in `tests/browser/`, and release smoke checks in `tests/deployment/`. Immutable upstream compatibility inputs and provenance are under `tests/fixtures/`.
- `public/` contains the PWA assets, the version index and the generated datasets (`public/store/`).
- `assets/source/` preserves supplied source artwork. Use optimized copies from `public/assets/` in the app.
- `gtnh@ShadowTheAge/` is a read-only upstream submodule. Do not edit or commit changes inside it.

## Build, Test, and Development Commands

```sh
npm ci               # Install locked dependencies
npm run dev          # Start local Vite development
npm run dev:lan      # Expose HTTP development server to phones on the LAN
npm run lint         # Check TypeScript and Svelte lint rules
npm run lint:tokens  # Keep colors in src/styles/tokens.css
npm run deadcode     # Find unused files, exports, and dependencies
npm run check        # Run Svelte and TypeScript diagnostics
npm test             # Run all Vitest suites once
npm run build        # Produce the PWA in dist/
npm run test:browser # Check the built app in a real browser (--help)
npm run quality      # Run every required validation gate
```

## Coding Style & Naming Conventions

Use TypeScript with strict types and two-space indentation. Prefer small Svelte components, plain interfaces, and descriptive camelCase functions and variables. Components use PascalCase filenames such as `RecipeGrid.svelte`; tests use `*.test.ts`.

ESLint and Knip enforce source quality and dead-code boundaries. Match surrounding style, use semicolons in TypeScript, and run `npm run quality` before committing. Never use raw upstream tooltip HTML without explicit sanitization. Follow `docs/architecture.md` when moving state or introducing a new data layer.

## UI Conventions

New UI must look like it was always part of the app. Before styling anything, find the closest existing screen and reuse its building blocks rather than restyling them.

### The look

1. **Three surfaces.** The page is dark stone. Bevelled stone panels (`nei-panel`) hold recipes and other game content only. Pop-ups use the one window frame, `Window.svelte`. Don't invent a fourth kind of card, and don't put a panel inside a panel.
2. **Square corners.** Everything has square corners.
3. **Grey plus gold.** Controls are grey and gold marks what is selected, focused or in progress. Red is for errors, deleting and the Feedback button; green can mark a success. Blue, purple and the other bright colors belong to game text.
4. **Two fonts, two jobs, nothing below 12px** outside game content. See the fonts rule below.
5. **One of each part.** Use the shared part in the table below. If it doesn't fit, extend it.
6. **Quiet states.** Loading and errors take the place of the content they stand for and never push other content around. Show one loading bar at a time: a full one while there is nothing to show, then a thin one above content that is still growing. Say what happened and offer "Try again" when that can help. File names, page counts, error codes and stack traces go under "Technical details".
7. **Say it once.** In lists, show what differs between rows. Leave out what every row shares, and don't repeat a selected state in words elsewhere.
8. **Sentence case, in the player's words.** "Versions", not "Datasets". "Recipes", not "records". "Wiremill", not "WIREMILL". Names from the game's code, such as ore dictionary names and filters, use the `symbol` class.
9. **Easy to tap, easy to see.** Controls are at least 40px high on phones and share one gold focus outline. Keyboard hints such as `[ctrl]` don't appear on touch screens. On phones, lists such as quest chapters take the whole screen instead of sitting in a sidebar.
10. **Game screens stay exact.** Recipe layouts, slots, item tooltips and quest maps match the game. Show text there only where the game draws it. When the game frames a page, copy its line instead of reusing an app border.

| Need                       | Use                                                  |
| -------------------------- | ---------------------------------------------------- |
| Pop-up                     | `ui/Window.svelte`                                   |
| Search or filter           | `ui/SearchField.svelte`                              |
| Dropdown, checkbox         | `ui/Select.svelte`, `ui/Checkbox.svelte`             |
| Slider                     | `ui/Slider.svelte`                                   |
| Pages                      | `ui/Pager.svelte` with `pageRange`                   |
| Loading                    | `ui/LoadingProgress.svelte`, `ui/ProgressBar.svelte` |
| Nothing to show, or failed | `ui/EmptyState.svelte`                               |
| Explain a change, once     | `ui/GuideBubble.svelte`                              |
| Explain on request         | `ui/InfoTip.svelte`                                  |
| Close or clear             | `ui/CloseIcon.svelte`                                |
| Item with actions          | `items/ItemActionRow.svelte`                         |
| Pick one, then confirm     | Framed rows as in `recipes/DownloadWindow.svelte`    |
| Wide content               | `use:fadeOverflow`                                   |

### Details

- **Colors come from `src/styles/tokens.css` only.** Use semantic tokens: `--color-text`, `--color-text-muted`, `--color-text-subtle`, `--color-surface`, `--color-surface-raised`, `--color-surface-sunken`, `--color-border`, `--color-border-subtle`, `--color-focus`, `--color-warning`, `--color-danger`, `--color-success`, `--color-accent`. Use palette tokens (`--neutral-40`, `--slate-73`) only when no semantic token fits, and never write hex colors in components. If a genuinely new color is needed, add it to `tokens.css` with a semantic name. `npm run lint:tokens` (part of `npm run quality`) rejects hex, `rgb()` and `hsl()` literals outside that file, in stylesheets, inline styles, `style:` directives and SVG paint attributes, and undefined custom properties. It does not read `<script>` code, so don't build colors there either.
- **Minecraft formatting colors** (`--mc-0` to `--mc-f`) match the game exactly. Use them only for game text and formatting codes.
- **Two fonts, two jobs.** The Minecraft pixel font is for game-facing chrome: buttons, item names, recipe and machine titles, and quest text. Its sizes follow the pixel grid (18px is the button size). The system UI font is for dense or explanatory text, such as hints, metadata, inputs and long descriptions. Size it with `--text-*` tokens (`--text-sm` 12px is the default small label size).
- **Shape and spacing.** Use `--space-1` to `--space-6`. The `--radius-*` tokens are for game art that is rounded in the game, such as tooltips.
- **Controls.** Buttons and links that act like buttons use `class="mc-button"` inside the `.mc-theme` scope. Variants are `primary`, `delete`, `wrap`, `small` and `icon-button`; add a variant in `src/mc-controls.css` instead of restyling a button locally. Item and fluid slots use `SlotSurface.svelte`. Machine UI art uses `UiTexture.svelte`. Formatted game text uses `MinecraftText.svelte`. Back navigation uses `BackIcon.svelte`.
- **States.** Hover must not be the only way to reach information, because touch has no hover.
- **Status text.** Quiet notes (a corrected search, a fallback, an empty state) use `--color-text-subtle` at `--text-sm`, inline with the content. Don't use banners or toasts unless the user must act.
- **Verify visually.** Visual changes need desktop and mobile (390px wide) screenshots compared against a neighboring existing screen before you commit.

## Testing Guidelines

Vitest is the unit-test framework. Add focused tests for decoder validation, search behavior, recipe slot layouts, hashes, and deterministic output. Preserve existing format fixtures when introducing a new upstream shape; add a new versioned fixture directory instead of replacing one.

## Analytics

After finishing a major feature, look at `src/lib/analytics.ts` and decide whether it needs an event of its own, a
property on an existing event, or nothing. Track only what answers a real question about use or failures. Suggest it to
the user first, and add it only once they agree or if they asked for it beforehand.

## Dataset Export Work

Use `npm run export -- <version>` to create or update a GTNH dataset, and read `docs/exporting.md` first. The command runs unattended: don't manage the game client, edit its output or repair a pack by hand. Fix the tool and run it again. Keep both ShadowTheAge submodules read-only and never touch an existing player instance.

## Commit & Pull Request Guidelines

History follows Conventional Commit-style subjects, primarily `feat:` and `fix:`. Keep commits scoped and imperative, for example `fix: preserve shaped recipe slots`.

Pull requests should include a concise behavior summary, verification commands, related issue links, and desktop/mobile screenshots for visual changes. Call out generated pack changes, asset-size impact, schema changes, and compatibility-fixture additions explicitly.
