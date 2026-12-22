/** Inks of the light GUI that NEI's dark theme draws in the panel's own text color. */
const PANEL = new Set([0, 0x202020, 0x372a1d, 0x404040, 0x555555, 0xa87a5e]);

const TONES: Record<number, string> = {
  0x005500: 'success',
  0x00ff00: 'decay',
  0x303030: 'muted',
  0x808080: 'label',
  0x80ff20: 'enchantment',
  0x999999: 'muted',
  0xa9000a: 'warning',
  0xaa00aa: 'unstable',
  0xab0000: 'cost',
  0xbfbfbf: 'light',
  0xc62140: 'warning',
  0xff0000: 'red',
  0xffaa00: 'caution',
  0xffb9aa: 'loot',
  0xfff200: 'muted',
  0xffff00: 'diagram',
  0xffffff: 'white',
};

// The pack's resource pack prints these values muted: "Max health: &#99999920.0".
const MUTED_VALUES: Record<string, RegExp> = {
  'mob-info': /^(Max health|Usage|Time): /,
  'nei-mobsinfo.villagertradeshandler': /^(Name|Mod): /,
  'nei-witchery_brewing': /^Power required: /,
  'nei-witchery_brewing_plus': /^Power required: /,
};

/** Split a captured line into its label and the value NEI prints muted. */
export function mutedValue(category: string, text: string): [string, string?] {
  const label = MUTED_VALUES[category]?.exec(text)?.[0];
  return label ? [label, text.slice(label.length)] : [text];
}

const BREEDING = /neiaddons\.|^nei-genetics\./;
const ENDER_IO = /^nei-(EnderIO|EIO)/;

/**
 * The tone of a captured line. The export runs with the light GUI, and the pack's dark theme
 * recolors its text by handler. No tone means the panel's own text color.
 */
export function nativeInk(category: string, color: number | undefined, text = '') {
  if (color === undefined || PANEL.has(color)) return undefined;
  if (color === 0xffffff && BREEDING.test(category))
    return text.startsWith('[') ? 'warning' : undefined;
  if (color === 0x808080 && ENDER_IO.test(category)) return undefined;
  if (color === 0xff0000 && category === 'mob-info') return 'infernal';
  return TONES[color];
}
