# Minecraft controls and catalogue labels

Action buttons use the actual Minecraft button sprites from the existing pinned
GTNH Shadow UI 5.47 pack. The source and licence are recorded in
`assets/source/machine-ui/shadow-ui-provenance.json`. Exact source widgets and
crop provenance are in `assets/source/machine-ui/buttons/`; the same
CC-BY-NC-SA-4.0 licence and attribution apply to these crops.

Reproduce from the verified pack:

```sh
npm run ui:buttons -- .export-work/shadow-ui-5.47/Shadow.UI.v5.47.zip
```

The generator checks the complete ZIP digest before reading
`assets/minecraft/textures/gui/widgets.png`. The disabled, normal and hovered
200×20 regions start at `(0,46)`, `(0,66)` and `(0,86)`. Cropping preserves the
original pixels; no recolouring is performed. CSS border images retain the
two-pixel native bevel as four CSS pixels while stretching the flat centre to
fit each label. All three tiny PNGs participate in the existing offline precache.

Text follows `dark_mode_utils.target.button_font` in the pack metadata. Primary
actions are warm gold and destructive actions pale red when idle. Every button
turns gold with the hover texture on hover or keyboard focus, and selected
navigation and toggle buttons keep that state. Keyboard focus also has a gold
outline. Disabled buttons don't react to the pointer.

`src/mc-controls.css` defines an explicit `mc-button` opt-in under the body
`mc-theme` class. This also covers dialogs rendered outside the app shell.
Item slots, machine icons and recipe widgets keep their dedicated rendering.
Standard buttons use the Minecraft font at 18px and `small` ones at 14px. All are
at least 40px high, and standard ones 44px on phones. Width follows the text;
grouped actions wrap between buttons rather than clipping or splitting a label.
The variants are listed in [`AGENTS.md`](../AGENTS.md#ui-conventions).

Catalogue item names use the same Minecraft font at its native 9px grid, with a
one-pixel shadow and the existing single-line ellipsis. Full names remain in the
tooltips. Inputs and explanatory text use the system font.

Browser verification:

```sh
npm run test:mc-controls -- <app-url> <playwright-module> [screenshots]
```

This checks real normal/hover/focus/disabled states, unchanged button bounds on
hover, catalogue names, item-slot isolation, 320/390px layouts, modal action
labels, and recipe pagination. Existing landing and native machine tests cover
navigation, offline use and sticky-ruler layering.
