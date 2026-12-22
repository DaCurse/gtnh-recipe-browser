# Repository Guidelines

## Project Structure & Module Organization

- `src/` contains the Svelte 5 + TypeScript application. Reusable UI and data modules live in `src/lib/`; the search worker is in `src/workers/`.
- `tools/pack-builder/` decodes ShadowTheAge format-v5 exports and creates deterministic MessagePack recipe shards and WebP sprite sheets.
- `tests/` contains Vitest suites, browser interaction checks in `tests/browser/`, and release smoke checks in `tests/deployment/`. Immutable upstream compatibility inputs and provenance are under `tests/fixtures/`.
- `public/` contains the PWA assets, version index, and generated real-data pack served by Vite.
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
npm run quality      # Run every required validation gate
```

Use `npm run pack -- --help` conventions documented in `README.md` to generate datasets. Run `npm run verify-pack -- --pack <dir> --atlas <file>` before publishing or committing generated assets.

## Coding Style & Naming Conventions

Use TypeScript with strict types and two-space indentation. Prefer small Svelte components, plain interfaces, and descriptive camelCase functions and variables. Components use PascalCase filenames such as `RecipeGrid.svelte`; tests use `*.test.ts`.

ESLint and Knip enforce source quality and dead-code boundaries. Match surrounding style, use semicolons in TypeScript, and run `npm run quality` before committing. Never use raw upstream tooltip HTML without explicit sanitization. Follow `docs/architecture.md` when moving state or introducing a new data layer.

## UI Conventions

New UI must look like it was always part of the app. Before styling anything, find the closest existing screen and reuse its building blocks rather than restyling them.

- **Colors come from `src/styles/tokens.css` only.** Use semantic tokens: `--color-text`, `--color-text-muted`, `--color-text-subtle`, `--color-surface`, `--color-surface-raised`, `--color-surface-sunken`, `--color-border`, `--color-border-subtle`, `--color-focus`, `--color-warning`, `--color-danger`, `--color-success`, `--color-accent`. Use palette tokens (`--neutral-40`, `--slate-73`) only when no semantic token fits, and never write hex colors in components. If a genuinely new color is needed, add it to `tokens.css` with a semantic name. `npm run lint:tokens` (part of `npm run quality`) rejects hex, `rgb()` and `hsl()` literals outside that file, in stylesheets, inline styles, `style:` directives and SVG paint attributes, and undefined custom properties. It does not read `<script>` code, so don't build colors there either.
- **Minecraft formatting colors** (`--mc-0` to `--mc-f`) match the game exactly. Use them only for game text and formatting codes.
- **Two fonts, two jobs.** The Minecraft pixel font is for game-facing chrome: buttons, item names, recipe and machine titles, and quest text. Its sizes follow the pixel grid (18px is the button size). The system UI font is for dense or explanatory text, such as hints, metadata, inputs and long descriptions. Size it with `--text-*` tokens (`--text-sm` 12px is the default small label size).
- **Shape and spacing.** Use `--radius-sm|md|lg|xl|pill` and `--space-1` to `--space-6`. Minecraft-textured controls stay square (radius 0).
- **Controls.** Buttons and links that act like buttons use `class="mc-button"` inside the `.mc-theme` scope. Variants are `primary`, `delete` and `wrap`; add a variant in `src/mc-controls.css` instead of restyling a button locally. Item and fluid slots use `SlotSurface.svelte`. Machine UI art uses `UiTexture.svelte`. Formatted game text uses `MinecraftText.svelte`. Loading states use `LoadingProgress.svelte`. Back navigation uses `BackIcon.svelte`.
- **States.** Every interactive element needs a visible `:focus-visible` style, which defaults to `--color-focus`. Hover states must not be the only way to reach information, because touch has no hover. Touch targets should be at least 40px high.
- **Status text.** Quiet notes (a corrected search, a fallback, an empty state) use `--color-text-subtle` at `--text-sm`, inline with the content. Don't use banners or toasts unless the user must act.
- **Verify visually.** Visual changes need desktop and mobile (390px wide) screenshots compared against a neighboring existing screen before you commit.

## Testing Guidelines

Vitest is the unit-test framework. Add focused tests for decoder validation, search behavior, recipe slot layouts, hashes, and deterministic output. Preserve existing format fixtures when introducing a new upstream shape; add a new versioned fixture directory instead of replacing one.

## Dataset Export Work

Use `npm run export -- <version>` to create or update a GTNH dataset, and read `docs/agent-data-export-runbook.md` first. The command runs unattended: don't manage the game client, edit its output or repair a pack by hand. Fix the tool and run it again. Keep both ShadowTheAge submodules read-only and never touch an existing player instance.

## Commit & Pull Request Guidelines

History follows Conventional Commit-style subjects, primarily `feat:` and `fix:`. Keep commits scoped and imperative, for example `fix: preserve shaped recipe slots`.

Pull requests should include a concise behavior summary, verification commands, related issue links, and desktop/mobile screenshots for visual changes. Call out generated pack changes, asset-size impact, schema changes, and compatibility-fixture additions explicitly.
