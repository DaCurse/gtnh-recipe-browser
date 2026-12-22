export interface GtMetadata {
  key: string;
  value: number;
}

export interface GtPower {
  voltage: number;
  amperage: number;
  durationTicks: number;
}

const fuelTypes = ['Diesel', 'Gas', 'Hot', 'Dense Steam', 'Plasma', 'Magic'];
const voltageTiers = [
  'LV',
  'MV',
  'HV',
  'EV',
  'IV',
  'LuV',
  'ZPM',
  'UV',
  'UHV',
  'UEV',
  'UIV',
  'UMV',
  'UXV',
  'MAX',
];
const coilTiers = [
  'Cupronickel',
  'Kanthal',
  'Nichrome',
  'TPV',
  'HSS-G',
  'HSS-S',
  'Naquadah',
  'Naquadah Alloy',
  'Trinium',
  'Electrum Flux',
  'Awakened Draconium',
  'Infinity',
  'Hypogen',
  'Eternal',
];

export interface GtMetadataContext {
  recipeType: string;
  voltageTier: number;
  /** Generators that burn items state energy per item, in thousands. */
  itemFuel?: boolean;
}

// gt.nei.chemplant.tier.1 to .8, GT5-Unofficial 5.09.54.279.
const chemicalPlantTiers = [
  'Bronze',
  'Steel',
  'Aluminium',
  'Stainless Steel',
  'Titanium',
  'Tungstensteel',
  'Laurenium',
  'Botmium',
];

/** Notes for the machine's own code, which NEI does not print either. */
const internalKeys = new Set([
  'sparge_max_byproduct',
  'skip_cell_recipe_generation',
  'eu_multiplier',
  'fluid_type',
]);

// GTValues.TIER_COLORS, GT5-Unofficial 5.09.54.265. The browser uses the colours
// without the in-game underline/bold decorations.
const tierFormats: Readonly<Record<string, readonly string[]>> = {
  ULV: ['c'],
  LV: ['2'],
  MV: ['6'],
  HV: ['e'],
  EV: ['8'],
  IV: ['9'],
  LuV: ['d'],
  ZPM: ['b'],
  UV: ['2', 'n'],
  UHV: ['4', 'n'],
  UEV: ['5', 'n'],
  UIV: ['1', 'l', 'n'],
  UMV: ['c', 'l', 'n'],
  UXV: ['4', 'l', 'n'],
  MAX: ['f', 'l', 'n'],
  'MAX+': ['f', 'l', 'n', 'o'],
};
export function voltageTierFormats(tier: string): readonly string[] {
  return tierFormats[tier]?.filter((format) => /^[0-9a-f]$/.test(format)) ?? [];
}

// GTValues.VOLTAGE_NAMES, keyed by abbreviation rather than the packed tier index.
const tierDescriptions: Readonly<Record<string, string>> = {
  ULV: 'Ultra Low Voltage',
  LV: 'Low Voltage',
  MV: 'Medium Voltage',
  HV: 'High Voltage',
  EV: 'Extreme Voltage',
  IV: 'Insane Voltage',
  LuV: 'Ludicrous Voltage',
  ZPM: 'ZPM Voltage',
  UV: 'Ultimate Voltage',
  UHV: 'Ultimate High Voltage',
  UEV: 'Ultimate Extreme Voltage',
  UIV: 'Ultimate Insane Voltage',
  UMV: 'Ultimate Mega Voltage',
  UXV: 'Ultimate Extended Mega Voltage',
  MAX: 'Maximum Voltage',
  'MAX+': 'Above Maximum Voltage',
};

export function voltageTierDescription(tier: string): string {
  return `Tier: ${tierDescriptions[tier] ?? tier}`;
}

export function recipeMetadataDescription(line: string): string {
  const descriptions: ReadonlyArray<readonly [string, string]> = [
    ['Heat:', 'Required heat and coils'],
    ['Requires low gravity', 'Needs low gravity'],
    ['Requires cleanroom', 'Needs a working cleanroom'],
    ['Fuel type:', 'Generator fuel category'],
    ['Fuel Density:', 'Energy per litre of fuel'],
    ['Fuel Value:', 'Energy or running time per item'],
    ['Start:', 'Fusion startup energy'],
    ['Multi-step plasma', 'Multi-step plasma processing'],
    ['Single-step plasma', 'Single-step plasma processing'],
    ['Plasma tier:', 'Plasma processing tier'],
    ['Requires tier', 'Required machine upgrade tier'],
    ['QFT focus tier:', 'Quantum Force Transformer focus tier'],
    ['Glass tier:', 'Required glass tier'],
    ['Recycle recipe', 'Recovers materials'],
    ['Kinetic energy:', 'Allowed kinetic energy range'],
  ];
  return (
    descriptions.find(([prefix]) => line.startsWith(prefix))?.[1] ??
    'Machine-specific recipe information'
  );
}

export function voltageTierName(tier: number): string {
  return voltageTiers[tier] ?? `T${tier}`;
}

/** GTUtility.getTier, counted from LV like the packed tiers. */
function voltageTierOf(voltage: number): number {
  let tier = 0;
  while (voltage > 32 * 4 ** tier) tier++;
  return tier;
}

function formatAmount(value: number): string {
  if (value >= 1_000_000_000) return `${Number((value / 1_000_000_000).toFixed(2))}B`;
  if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(2))}M`;
  if (value >= 1_000) return `${Number((value / 1_000).toFixed(2))}k`;
  return value.toLocaleString('en-US');
}

const exact = (value: number) => value.toLocaleString('en-US');

function fusionTier(startupEu: number): number | null {
  if (startupEu < 160_000_000) return 1;
  if (startupEu < 320_000_000) return 2;
  if (startupEu < 640_000_000) return 3;
  if (startupEu < 5_120_000_000) return 4;
  if (startupEu < 20_480_000_000) return 5;
  return null;
}

function heatRequired(heat: number, context?: GtMetadataContext): string {
  const rawTier = Math.min(13, Math.max(0, (heat - 1_800) / 900));
  const tier = Math.ceil(rawTier);
  if (context?.recipeType === 'Blast Furnace' && tier > 0) {
    const ebfTierSkip = 1 + Math.ceil((rawTier - tier + 1) * 9);
    if (ebfTierSkip <= context.voltageTier + 2) {
      if (context.voltageTier >= ebfTierSkip) {
        return `Heat: ${heat}K (Volc ${coilTiers[tier]} / EBF ${coilTiers[tier - 1]})`;
      }
      return `Heat: ${heat}K (Volc ${coilTiers[tier]} / ${voltageTiers[ebfTierSkip]} EBF ${coilTiers[tier - 1]})`;
    }
  }
  return `Heat: ${heat}K (${coilTiers[tier]})`;
}

export function formatGtMetadata(metadata: GtMetadata, context?: GtMetadataContext): string | null {
  switch (metadata.key) {
    case 'low_gravity':
      return metadata.value === 1 ? 'Requires low gravity' : null;
    case 'cleanroom':
      return metadata.value === 1 ? 'Requires cleanroom' : null;
    case 'fuel_type':
      return `Fuel type: ${fuelTypes[metadata.value] ?? metadata.value}`;
    case 'fuel_value':
      return context?.itemFuel
        ? `Fuel Value: ${exact(metadata.value * 1_000)} EU/item`
        : `Fuel Density: ${exact(metadata.value)} EU/L`;
    case 'fusion_threshold': {
      const tier = fusionTier(metadata.value);
      return `Start: ${exact(metadata.value)} EU${tier === null ? '' : ` (Mk-${tier})`}`;
    }
    case 'fog_plasma_multistep':
      return metadata.value === 1 ? 'Multi-step plasma' : 'Single-step plasma';
    case 'fog_plasma_tier':
      return `Plasma tier: ${metadata.value}`;
    case 'pcb_factory_tier':
    case 'nano_forge_tier':
      return `Requires tier ${metadata.value}`;
    case 'qft_focus_tier':
      return `QFT focus tier: ${metadata.value}`;
    case 'GLASS':
      return `Glass tier: ${voltageTiers[metadata.value - 1] ?? metadata.value}`;
    case 'recycle':
      return metadata.value === 1 ? 'Recycle recipe' : null;
    case 'coil_heat':
      return heatRequired(metadata.value, context);
    case 'nke_range':
      return `Kinetic energy: ${metadata.value % 10_000} - ${Math.floor(metadata.value / 10_000)} MeV`;
    case 'purification_plant_base_chance':
      return `Base success chance: ${metadata.value.toFixed(1)}%`;
    case 'defc_casing_tier':
      return `Tier Casing: ${metadata.value}`;
    case 'chemplant_casing_tier': {
      const casing = chemicalPlantTiers[metadata.value];
      return `Tier: ${metadata.value + 1}${casing ? ` - ${casing}` : ''}`;
    }
    case 'coal_casing_tier':
      return `Casing Tier: ${voltageTiers[metadata.value - 1] ?? metadata.value}`;
    case 'nanochip_assembly_matrix_tier':
      return `Casing Tier: ${voltageTiers[metadata.value - 1] ?? metadata.value}`;
    case 'precise_assembler_casing_tier':
      return `Need Mk-${metadata.value} Casing`;
    case 'nfr_coil_tier':
      return `Need Tier ${metadata.value} Coil`;
    case 'space_elevator_module_tier':
      return `Needs Mk-${metadata.value} Module`;
    case 'algae_pond_tier':
      return `Algae Pond Tier: ${metadata.value}`;
    case 'compression_tier':
      return metadata.value === 2
        ? 'Requires Stabilized Black Hole'
        : metadata.value === 1
          ? 'Requires HIP Unit'
          : null;
    case 'centrifuge_heavy_mode':
      return metadata.value === 1 ? 'Requires Heavy Mode' : null;
    case 'dissolution_tank_ratio':
      return `Ratio: ${metadata.value}:1`;
    case 'fog_exotic_tier':
      // The page says what the machine asks for instead; see machinePower.
      return null;
    case 'lng_basic_output':
      return `Basic Output Voltage: ${exact(metadata.value)} EU/t`;
    case 'lftr_output_power':
      return `Power: ${exact(metadata.value)} EU/t per Dynamo`;
    case 'mass':
      return `Mass: ${exact(metadata.value)} kg`;
    case 'half-life':
      return `Half-life: ${Number((metadata.value / 60).toFixed(2))} minutes`;
    case 'rtg_duration_in_days':
      return `Fuel Value: ${exact(metadata.value * 365)} Minecraft Days`;
    case 'research_station_data':
      return `Min Computation: ${exact(researchStationData(metadata.value).minimumComputation)} /s`;
    default:
      if (internalKeys.has(metadata.key)) return null;
      return `${metadata.key}: ${formatAmount(metadata.value)}`;
  }
}

export function formatCircuitConflicts(circuitConflicts: number): string {
  if (circuitConflicts === 0) return 'No recipe conflicts';
  const circuits: number[] = [];
  let remaining = circuitConflicts;
  while (remaining !== 0) {
    const bit = Math.log2(remaining & -remaining);
    circuits.push(bit);
    remaining &= remaining - 1;
  }
  return circuits.length === 1
    ? `Recipe conflicts on circuit #${circuits[0]}`
    : `Recipe conflicts on circuits #${circuits.join(', #')}`;
}

/** Recipe maps whose entries carry one EU for one tick because the machine sets no power. */
const POWERLESS_TYPES = new Set([
  'Foundry Module Components',
  'Godforge Upgrades',
  'High Temperature Gas Reactor',
  'Isotope Decay',
]);

/** ResearchStationFrontend: the amperage in the low 16 bits, the slowest computation above. */
function researchStationData(value: number) {
  return {
    amperage: value % 65_536,
    minimumComputation: Math.max(1, Math.floor(value / 65_536)),
  };
}

export interface PrintedPower {
  total: number;
  perTick: number;
  labels: { total: string; usage: string };
  /** Tier the game prints behind the power, if it prints one. */
  voltageTier?: number;
  durationTicks?: number;
  lines?: string[];
}

/** Power of the machines whose page works it out from the recipe in its own way. */
export function machinePower(
  recipeType: string,
  gt: GtPower & { metadata: readonly GtMetadata[] },
  outputIds: readonly string[] = [],
): PrintedPower | undefined {
  const value = (key: string) => gt.metadata.find((metadata) => metadata.key === key)?.value;
  if (recipeType === 'Heliofusion Exoticizer') {
    // GodforgeExoticFrontend: quark-gluon plasma takes seven of the listed plasmas, magmatter one.
    const picks = outputIds.some((id) => id.endsWith(':quarkgluonplasma')) ? 7 : 1;
    const perTick = gt.voltage * gt.amperage;
    return {
      total: perTick * gt.durationTicks,
      perTick,
      labels: { total: 'Total', usage: 'Usage' },
      durationTicks: gt.durationTicks,
      lines: [`Requests ${picks} random plasma`, 'See the controller for details'],
    };
  }
  if (recipeType === 'Transcendent Plasma Mixer') {
    // TranscendentPlasmaMixerFrontend: the recipe stores the power per litre.
    const perTick = gt.voltage * (value('eu_multiplier') ?? 10);
    return {
      total: perTick * gt.durationTicks,
      perTick,
      labels: { total: 'Total', usage: 'Average' },
      voltageTier: voltageTierOf(perTick),
      durationTicks: gt.durationTicks,
    };
  }
  const research = value('research_station_data');
  if (recipeType === 'Research Station' && research !== undefined) {
    // The recipe's duration is the computation it takes, not a time.
    const { amperage, minimumComputation } = researchStationData(research);
    const perTick = gt.voltage * amperage;
    const seconds = 1 + Math.trunc((gt.durationTicks - minimumComputation) / minimumComputation);
    return {
      total: seconds * 20 * perTick,
      perTick,
      labels: { total: 'Max EU', usage: 'Usage' },
      lines: [`Computation: ${exact(gt.durationTicks)}`],
    };
  }
  return undefined;
}

export function printsPower(recipeType: string): boolean {
  return !POWERLESS_TYPES.has(recipeType);
}

export function hasRelevantPower(gt: GtPower | null): gt is GtPower {
  return gt !== null && gt.voltage > 0 && gt.amperage > 0 && gt.durationTicks > 0;
}
