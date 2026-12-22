import { describe, expect, it } from 'vitest';
import {
  formatCircuitConflicts,
  formatGtMetadata,
  hasRelevantPower,
  machinePower,
  voltageTierName,
} from '../src/lib/recipes/recipeMetadata';

describe('GT recipe metadata', () => {
  it('formats semi-fluid fuel values in EU per litre', () => {
    expect(formatGtMetadata({ key: 'fuel_value', value: 48 })).toBe('Fuel Density: 48 EU/L');
  });

  it('states item fuels per item', () => {
    expect(
      formatGtMetadata(
        { key: 'fuel_value', value: 125_000 },
        { recipeType: 'Naquadah Reactor', voltageTier: 0, itemFuel: true },
      ),
    ).toBe('Fuel Value: 125,000,000 EU/item');
  });

  it.each([
    ['fusion_threshold', 60_000_000, 'Start: 60,000,000 EU (Mk-1)'],
    ['chemplant_casing_tier', 3, 'Tier: 4 - Stainless Steel'],
    ['nanochip_assembly_matrix_tier', 8, 'Casing Tier: UV'],
    ['compression_tier', 1, 'Requires HIP Unit'],
    ['compression_tier', 2, 'Requires Stabilized Black Hole'],
    ['half-life', 156, 'Half-life: 2.6 minutes'],
    ['rtg_duration_in_days', 2, 'Fuel Value: 730 Minecraft Days'],
    ['research_station_data', 48 * 65_536 + 5, 'Min Computation: 48 /s'],
    ['lng_basic_output', 2_200, 'Basic Output Voltage: 2,200 EU/t'],
    ['eu_multiplier', 3, null],
  ])('prints %s %i in the words of the game', (key, value, text) => {
    expect(formatGtMetadata({ key, value })).toBe(text);
  });

  it('formats known flags and preserves unknown metadata', () => {
    expect(formatGtMetadata({ key: 'cleanroom', value: 1 })).toBe('Requires cleanroom');
    expect(formatGtMetadata({ key: 'cleanroom', value: 0 })).toBeNull();
    expect(formatGtMetadata({ key: 'coil_heat', value: 10800 })).toBe(
      'Heat: 10800K (Awakened Draconium)',
    );
    expect(formatGtMetadata({ key: 'custom_rule', value: 2500 })).toBe('custom_rule: 2.5k');
  });

  it('hides default zero power while retaining real ULV recipes', () => {
    expect(hasRelevantPower({ voltage: 0, amperage: 0, durationTicks: 0 })).toBe(false);
    expect(hasRelevantPower({ voltage: 8, amperage: 1, durationTicks: 20 })).toBe(true);
  });

  it('works out the power of machines that print it their own way', () => {
    // Both as shown in NEI for 2.9.2.
    expect(
      machinePower('Transcendent Plasma Mixer', {
        voltage: 14_514_983,
        amperage: 1,
        durationTicks: 100,
        metadata: [],
      }),
    ).toMatchObject({ total: 14_514_983_000, perTick: 145_149_830, voltageTier: 12 });
    expect(
      machinePower('Research Station', {
        voltage: 40_000,
        amperage: 1,
        durationTicks: 20_000,
        metadata: [{ key: 'research_station_data', value: 16 * 65_536 + 2 }],
      }),
    ).toMatchObject({
      total: 2_000_000_000,
      perTick: 80_000,
      lines: ['Computation: 20,000'],
    });
    const exotic = { voltage: 503_316_480, amperage: 1, durationTicks: 400, metadata: [] };
    expect(
      machinePower('Heliofusion Exoticizer', exotic, ['f:gregtech:quarkgluonplasma'])?.lines,
    ).toEqual(['Requests 7 random plasma', 'See the controller for details']);
    expect(
      machinePower('Heliofusion Exoticizer', exotic, ['f:gregtech:molten.magmatter'])?.lines?.[0],
    ).toBe('Requests 1 random plasma');
    expect(
      machinePower('Assembler', { voltage: 30, amperage: 1, durationTicks: 20, metadata: [] }),
    ).toBeUndefined();
  });

  it('uses ShadowTheAge voltage tier indices and circuit-conflict wording', () => {
    expect(voltageTierName(0)).toBe('LV');
    expect(voltageTierName(7)).toBe('UV');
    expect(formatCircuitConflicts(0)).toBe('No recipe conflicts');
    expect(formatCircuitConflicts(1 << 2)).toBe('Recipe conflicts on circuit #2');
    expect(formatCircuitConflicts((1 << 1) | (1 << 4))).toBe('Recipe conflicts on circuits #1, #4');
  });
});
