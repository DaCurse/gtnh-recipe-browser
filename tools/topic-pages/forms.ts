/** Tells the material and the form of an item from its ore dictionary names. */

/** Forms in the order of the page. Sizes of a wire or pipe are one form each. */
const FORMS: ReadonlyArray<readonly [prefix: string, label: string]> = [
  ['ingot', 'Ingot'],
  ['ingotHot', 'Hot ingot'],
  ['ingotDouble', 'Double ingot'],
  ['ingotTriple', 'Triple ingot'],
  ['ingotQuadruple', 'Quadruple ingot'],
  ['ingotQuintuple', 'Quintuple ingot'],
  ['gem', 'Gem'],
  ['gemChipped', 'Chipped gem'],
  ['gemFlawed', 'Flawed gem'],
  ['gemFlawless', 'Flawless gem'],
  ['gemExquisite', 'Exquisite gem'],
  ['dust', 'Dust'],
  ['dustSmall', 'Small dust'],
  ['dustTiny', 'Tiny dust'],
  ['nugget', 'Nugget'],
  ['block', 'Block'],
  ['cell', 'Cell'],
  ['cellMolten', 'Molten cell'],
  ['cellPlasma', 'Plasma cell'],
  ['plate', 'Plate'],
  ['plateDouble', 'Double plate'],
  ['plateTriple', 'Triple plate'],
  ['plateQuadruple', 'Quadruple plate'],
  ['plateQuintuple', 'Quintuple plate'],
  ['plateDense', 'Dense plate'],
  ['plateSuperdense', 'Superdense plate'],
  ['foil', 'Foil'],
  ['itemCasing', 'Item casing'],
  ['sheetmetal', 'Sheetmetal'],
  ['stick', 'Rod'],
  ['stickLong', 'Long rod'],
  ['bolt', 'Bolt'],
  ['screw', 'Screw'],
  ['ring', 'Ring'],
  ['round', 'Round'],
  ['gear', 'Gear'],
  ['gearGt', 'Gear'],
  ['gearGtSmall', 'Small gear'],
  ['rotor', 'Rotor'],
  ['spring', 'Spring'],
  ['springSmall', 'Small spring'],
  ['turbineBlade', 'Turbine blade'],
  ['lens', 'Lens'],
  ['nanite', 'Nanites'],
  ['frameGt', 'Frame box'],
  ['wireFine', 'Fine wire'],
  ...['01', '02', '04', '08', '12', '16'].flatMap(
    (size) =>
      [
        [`wireGt${size}`, `${Number(size)}x wire`],
        [`cableGt${size}`, `${Number(size)}x cable`],
      ] as const,
  ),
  ...['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Quadruple', 'Nonuple'].flatMap(
    (size) =>
      [
        [`pipe${size}`, `${size} pipe`],
        [`pipeRestrictive${size}`, `${size} restrictive pipe`],
      ] as const,
  ),
  ['toolHeadHammer', 'Hammer head'],
  ['toolHeadFile', 'File head'],
  ['toolHeadSaw', 'Saw blade'],
  ['toolHeadWrench', 'Wrench tip'],
  ['toolHeadDrill', 'Drill tip'],
  ['toolHeadChainsaw', 'Chainsaw tip'],
  ['toolHeadBuzzSaw', 'Buzzsaw blade'],
  ['ore', 'Ore'],
  ['variantOre', 'Ore'],
  ['oreSmall', 'Small ore'],
  ['rawOre', 'Raw ore'],
  ['crushed', 'Crushed ore'],
  ['crushedPurified', 'Purified crushed ore'],
  ['crushedCentrifuged', 'Centrifuged crushed ore'],
  ['dustImpure', 'Impure dust'],
  ['dustPure', 'Purified dust'],
  ['milled', 'Milled ore'],
];

const LONGEST_FIRST = FORMS.map(([prefix]) => prefix).sort((a, b) => b.length - a.length);

const LABELS = new Map(FORMS);
const ORDER = new Map(FORMS.map(([prefix], index) => [prefix, index]));

/** Forms that also exist for gases, such as Hydrogen Ice. */
const LOOSE = new Set([
  'cell',
  'cellMolten',
  'cellPlasma',
  'ore',
  'variantOre',
  'oreSmall',
  'rawOre',
]);
/** Forms that name the material best, first. */
export const BASE_FORMS = ['ingot', 'gem', 'dust', 'plate', 'wireGt01', 'cell', 'cellMolten'];

export const formLabel = (form: string) => LABELS.get(form) ?? form;
export const compareForms = (left: string, right: string) => ORDER.get(left)! - ORDER.get(right)!;
/** Forms that are cut, bent or pressed, unlike ingots, dusts and ores. */
export const isShape = (form: string) =>
  ORDER.get(form)! >= ORDER.get('plate')! && ORDER.get(form)! < ORDER.get('ore')!;
export const isLooseForm = (form: string) => LOOSE.has(form);

export interface MaterialForm {
  form: string;
  /** The material as the dictionary names it, such as `TungstenSteel`. */
  material: string;
}

/** `o:ingotTungstenSteel` is an ingot of TungstenSteel. */
export function materialForm(dictionaryId: string): MaterialForm | undefined {
  const name = dictionaryId.slice(2);
  const form = LONGEST_FIRST.find(
    (prefix) => name.startsWith(prefix) && /^[A-Z0-9]/.test(name.slice(prefix.length)),
  );
  if (!form) return undefined;
  const material = name.slice(form.length);
  // `AnyIron` accepts several materials.
  return /^Any[A-Z]/.test(material) ? undefined : { form, material };
}
