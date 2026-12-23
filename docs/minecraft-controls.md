# Minecraft controls

Buttons use the game's button textures from the pinned Shadow UI 5.47 pack. Which part to use for what is in
[`AGENTS.md`](../AGENTS.md#ui-conventions).

## Look

- `src/mc-controls.css` styles `mc-button` inside `mc-theme`, which also covers windows outside the app frame. Item slots,
  machine icons and recipe parts have their own drawing.
- Main actions are gold and deleting ones pale red. Every button turns gold on hover and keyboard focus, and selected ones
  stay so. Focus adds a gold outline. Disabled buttons don't react.
- Text is 18px, or 14px on `small` buttons. Buttons are at least 40px high, and standard ones 44px on phones.
- A button is as wide as its text. Groups wrap between buttons and never cut a label.
- Item names in the list use the font at 9px with a shadow, on one line. The tooltip has the full name.
- Inputs and explanations use the system font.

## Textures

```sh
npm run ui:buttons -- .export-work/shadow-ui-5.47/Shadow.UI.v5.47.zip
```

- It checks the pack's hash and cuts the 200×20 disabled, normal and hover buttons from
  `assets/minecraft/textures/gui/widgets.png`, at y 46, 66 and 86. No pixel is changed.
- CSS border images draw the two-pixel edge as four pixels and stretch the middle.
- Text colors follow `dark_mode_utils.target.button_font` of the pack.
- The three files are stored with the app for offline use.
- Sources and the CC BY-NC-SA 4.0 license are in `assets/source/machine-ui/`, in `shadow-ui-provenance.json` and `buttons/`.

## Check

`npm run test:browser -- mc-controls` covers the states, sizes that don't change on hover, item names, slots, 320px and
390px screens, window actions and pages of recipes.
