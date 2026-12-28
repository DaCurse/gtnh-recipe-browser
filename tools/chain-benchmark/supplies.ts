/**
 * Questions from the wiki's pages on benzene, polyethylene and platinum. The pages name what each
 * line takes, such as hydrogen or saltpeter, but rarely where to get it. That is where the ways
 * part, so most questions ask for one of those from something that a player has plenty of. The rest
 * follow the lines, which allow one way. A hash of the target decided the split.
 */
export interface Supply {
  split: 'supply' | 'supply-holdout';
  from: string;
  to: string;
  steps: number;
  /** What a good route goes through. Any one way counts. */
  through: RegExp;
}

type Row = [from: string, to: string, steps: number, through: RegExp];
const table = (split: Supply['split'], rows: Row[]) =>
  rows.map(([from, to, steps, through]): Supply => ({ split, from, to, steps, through }));

export const supplies: Supply[] = [
  ...table('supply', [
    // What a line takes.
    ['Netherrack Dust', 'Sulfur Dust', 3, /Centrifuge/],
    ['Hydrogen Sulfide', 'Sulfur Dust', 2, /Electrolyzer/],
    ['Crushed Pyrite Ore', 'Sulfur Dust', 5, /Pyrite Dust.*Electrolyzer/],
    ['Crushed Sphalerite Ore', 'Sulfur Dust', 5, /Sphalerite Dust.*Electrolyzer/],
    ['Sulfur Comb', 'Sulfur Dust', 4, /./],
    ['Blaze Powder', 'Sulfur Dust', 3, /./],
    ['Salt', 'Hydrochloric Acid', 3, /Chlorine.*Hydrochloric Acid|Sulfuric Acid/],
    ['Calcium Chloride Dust', 'Hydrochloric Acid', 3, /Chlorine/],
    ['Chlorine', 'Hydrochloric Acid', 1, /Chemical Reactor/],
    ['Ashes', 'Potassium Dust', 4, /Potash/],
    ['Oak Log', 'Potassium Dust', 6, /Ash.*Potash/],
    ['Saltpeter Dust', 'Potassium Dust', 1, /Electrolyzer/],
    ['Molten Potassium', 'Potassium Dust', 2, /Solidifier/],
    ['Salt', 'Sodium Dust', 1, /Electrolyzer/],
    ['Clay Dust', 'Sodium Dust', 2, /Electrolyzer/],
    ['Potassium Dust', 'Molten Potassium Disulfate', 3, /Potassium Disulfate Dust/],
    ['Sulfur Dust', 'Molten Potassium Disulfate', 3, /Potassium Disulfate Dust/],
    [
      'Charcoal',
      'Formic Acid',
      5,
      /Carbon Monoxide.*Formate.*Formic Acid|Carbon Monoxide.*Formic Acid/,
    ],
    ['Ammonia', 'Ammonium Chloride', 1, /Chemical Reactor/],
    ['Oak Log', 'Molten Polyethylene', 5, /Wood Gas.*Ethylene/],
    ['Apple', 'Molten Polyethylene', 7, /Ethanol.*Ethylene/],
    ['Wheat Seeds', 'Molten Polyethylene', 7, /Ethylene/],
    ['Coal', 'Benzene', 5, /Coal Tar|Coal Gas/],
    ['Oil', 'Benzene', 6, /Naphtha|Cracked/],
    ['Oak Log', 'Nitrobenzene', 6, /Benzene.*Nitrobenzene/],
    ['Water', 'Distilled Water', 2, /Distill/],
    ['Creosote Oil', 'Benzene', 6, /./],
    ['Mulch', 'Ethanol', 4, /Biomass.*Ethanol/],
    ['Netherrack Dust', 'Molten Potassium Disulfate', 5, /Sulfur Dust.*Potassium Disulfate/],
    ['Lepidolite Dust', 'Potassium Dust', 2, /Electrolyzer/],
    // The lines themselves.
    [
      'Platinum Metallic Powder Dust',
      'Palladium Dust',
      7,
      /Platinum Concentrate.*Palladium Enriched Ammonia.*Palladium/,
    ],
    [
      'Platinum Metallic Powder Dust',
      'Ruthenium Dust',
      10,
      /Platinum Residue.*Leach Residue.*Sodium Ruthenate.*Ruthenium Tetroxide/,
    ],
    ['Leach Residue Dust', 'Iridium Dust', 8, /Rarest Metal.*Iridium Metal Residue/],
    ['Leach Residue Dust', 'Ruthenium Dust', 7, /Sodium Ruthenate.*Ruthenium Tetroxide/],
    [
      'Purified Pentlandite Ore',
      'Palladium Dust',
      6,
      /Platinum Concentrate.*Palladium Enriched Ammonia/,
    ],
    [
      'Endstone Dust',
      'Iridium Dust',
      12,
      /Platinum Metallic.*Platinum Residue.*Leach Residue.*Rarest Metal.*Iridium Metal Residue/,
    ],
    ['Oil', 'Sulfuric Light Fuel', 1, /Distill/],
    ['Light Fuel', 'Molten Polyethylene', 4, /Steam-Cracked.*Ethylene/],
  ]),
  ...table('supply-holdout', [
    // What a line takes.
    ['Water', 'Hydrogen', 2, /Electrolyzer/],
    ['Phenol', 'Hydrogen', 2, /Electrolyzer/],
    ['Toluene', 'Hydrogen', 2, /Electrolyzer/],
    ['1,2-Dimethylbenzene', 'Hydrogen', 2, /Electrolyzer/],
    ['Oak Log', 'Hydrogen', 6, /Wood Gas|Wood Tar|Wood Vinegar|Charcoal/],
    ['Hydrogen Sulfide', 'Hydrogen', 3, /Electrolyzer|Sulfuric Acid/],
    ['Methane', 'Hydrogen', 3, /Electrolyzer/],
    ['Sugar Beet', 'Oxygen', 3, /Sugar.*Electrolyzer/],
    ['Sugar Canes', 'Oxygen', 3, /Sugar.*Electrolyzer/],
    ['Air', 'Oxygen', 3, /Centrifuge|Liquid Air/],
    ['Water', 'Oxygen', 2, /Electrolyzer/],
    ['Netherrack Dust', 'Oxygen', 4, /./],
    ['Air', 'Nitrogen', 3, /Centrifuge|Liquid Air/],
    ['Compressed Air Cell', 'Nitrogen', 1, /Centrifuge/],
    ['Netherrack Dust', 'Sulfuric Acid', 5, /Sulfur Dust/],
    ['Pyrite Dust', 'Sulfuric Acid', 4, /Sulfur Dioxide|Sulfur Dust/],
    ['Zinc Sulfate Dust', 'Sulfuric Acid', 2, /Electrolyzer/],
    ['Diluted Sulfuric Acid', 'Sulfuric Acid', 1, /Distill/],
    ['Nitrogen Dioxide', 'Nitric Acid', 1, /Chemical Reactor/],
    ['Air', 'Nitric Acid', 4, /Nitrogen.*Nitric Acid|Ammonia/],
    ['Nitrogen', 'Ammonia', 1, /Chemical Reactor/],
    ['Air', 'Ammonia', 4, /Nitrogen.*Ammonia/],
    ['Salt', 'Chlorine', 2, /Electrolyzer/],
    ['Calcium Chloride Dust', 'Chlorine', 1, /Electrolyzer/],
    ['Bone Meal', 'Calcium Dust', 4, /./],
    ['Bone', 'Calcium Dust', 4, /./],
    ['Calcite Dust', 'Calcium Dust', 3, /Electrolyzer|Quicklime/],
    ['Marble Dust', 'Calcium Dust', 3, /.*Electrolyzer/],
    ['Gypsum Dust', 'Calcium Dust', 3, /Electrolyzer/],
    ['Calcium Chloride Dust', 'Calcium Dust', 1, /Electrolyzer/],
    ['Egg', 'Calcium Dust', 5, /./],
    ['Zinc Sulfate Dust', 'Zinc Dust', 1, /Electrolyzer/],
    ['Crushed Sphalerite Ore', 'Zinc Dust', 5, /Sphalerite Dust.*Electrolyzer|Zinc Dust/],
    ['Ashes', 'Saltpeter Dust', 6, /Potash.*Potassium.*Saltpeter/],
    ['Potassium Dust', 'Saltpeter Dust', 2, /Nitric Acid/],
    ['Nitric Acid', 'Saltpeter Dust', 2, /Potassium/],
    ['Salt', 'Sodium Nitrate Dust', 3, /Sodium Dust/],
    ['Nitric Acid', 'Sodium Nitrate Dust', 2, /Sodium/],
    ['Charcoal', 'Carbon Monoxide', 3, /Chemical Reactor/],
    ['Oak Log', 'Carbon Monoxide', 5, /Charcoal|Wood Gas/],
    ['Tiny Pile of Carbon Dust', 'Carbon Monoxide', 3, /Chemical Reactor/],
    ['Endstone Dust', 'Platinum Metallic Powder Dust', 2, /Centrifuge/],
    ['End Stone', 'Platinum Metallic Powder Dust', 3, /Endstone Dust.*Centrifuge/],
    ['Moon Stone Dust', 'Platinum Metallic Powder Dust', 2, /Centrifuge/],
    ['Crushed Nickel Ore', 'Platinum Metallic Powder Dust', 2, /Chemical Bath + Mercury/],
    ['Purified Chalcopyrite Ore', 'Platinum Concentrate', 1, /Aqua Regia/],
    [
      'Purified Pentlandite Ore',
      'Platinum Metallic Powder Dust',
      6,
      /Platinum Concentrate.*Platinum Salt/,
    ],
    ['Platinum Comb', 'Platinum Metallic Powder Dust', 7, /./],
    ['Crushed Platinum Ore', 'Platinum Metallic Powder Dust', 5, /./],
    ['Hydrochloric Acid', 'Aqua Regia', 2, /Mixer[^>]*→ Aqua Regia/],
    ['Nitrogen Dioxide', 'Aqua Regia', 3, /Nitric Acid.*Aqua Regia/],
    ['Oak Log', 'Ethylene', 4, /Wood Gas|Ethanol/],
    ['Apple', 'Ethylene', 6, /Ethanol.*Ethylene/],
    ['Oak Sapling', 'Ethylene', 5, /Biomass.*Ethanol.*Ethylene/],
    ['Sugar Canes', 'Ethylene', 6, /Ethanol.*Ethylene/],
    ['Oil', 'Ethylene', 6, /Steam-Cracked|Ethane/],
    ['Natural Gas', 'Ethylene', 5, /./],
    ['Glowstone Dust', 'Gold Dust', 3, /Centrifuge/],
    // The lines themselves.
    [
      'Platinum Metallic Powder Dust',
      'Osmium Dust',
      8,
      /Platinum Residue.*Leach Residue.*Rarest Metal.*Acidic Osmium.*Osmium Solution/,
    ],
    [
      'Platinum Metallic Powder Dust',
      'Rhodium Dust',
      12,
      /Platinum Residue.*Rhodium Sulfate.*Crude Rhodium.*Rhodium Salt.*Rhodium Nitrate.*Filter Cake.*Reprecipitated Rhodium/,
    ],
    [
      'Rhodium Sulfate',
      'Rhodium Dust',
      10,
      /Crude Rhodium.*Rhodium Salt.*Rhodium Nitrate.*Filter Cake/,
    ],
    ['Platinum Residue Dust', 'Osmium Dust', 6, /Leach Residue.*Rarest Metal.*Acidic Osmium/],
    [
      'Purified Chalcopyrite Ore',
      'Platinum Dust',
      5,
      /Platinum Concentrate.*Reprecipitated Platinum/,
    ],
    [
      'Crushed Nickel Ore',
      'Osmium Dust',
      10,
      /Platinum Metallic.*Platinum Residue.*Rarest Metal.*Osmium/,
    ],
    ['Sulfuric Light Fuel', 'Ethylene', 4, /Light Fuel.*Cracked.*Ethylene/],
  ]),
];
