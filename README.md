# GTNH Recipe Browser

[Open the browser](https://dacurse.github.io/gtnh-recipe-browser/)

An item, recipe and quest browser for GregTech: New Horizons that runs outside the game.

- **Items.** Search items and fluids, and see their recipes and usages laid out as in NEI.
- **Multiblocks.** Turn every multiblock around in 3D, change its tiers, go through its layers, and see which blocks it needs and which hatches fit where.
- **Recipe Finder.** Find recipes in any machine by their inputs and outputs. **Recipe Chain** finds the steps from what you have to what you want.
- **Questbook Browser.** Read the GTNH questbook.
- **Versions.** Switch between GTNH versions, or download one to use offline.

The site collects anonymous usage statistics and feedback. Forks and local builds send nothing unless [configured](docs/analytics-and-feedback.md).

## Development

Developed with AI assistance. Requires Node.js 22:

```sh
npm ci
npm run dev      # Start the app
npm run quality  # Run every check
```

To add a GTNH version, run `npm run export -- <version>` ([guide](docs/exporting.md)).

More: [Architecture](docs/architecture.md) · [GitHub Pages deployment](docs/github-pages.md) · [Known gaps](docs/known-gaps.md)

## Credits

- Upstream exporter and browser work by ShadowTheAge ([MIT license](gtnh@ShadowTheAge/LICENSE)).
- [GTNH Shadow UI](https://github.com/Ranzuu/Shadow-UI) by Ranzu, CC BY-NC-SA 4.0. [Texture credits](assets/source/machine-ui/README.md)
- [Minecraft Font](https://github.com/IdreesInc/Minecraft-Font) by Idrees Hassan, SIL OFL 1.1. [Font credits](assets/source/minecraft-pixel-font/PROVENANCE.md)
- Minecraft, GTNH, and mod assets belong to their respective owners.
