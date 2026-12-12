import { describe, expect, it } from 'vitest';
import { decode, encode } from '@msgpack/msgpack';
import {
  boundedPage,
  ingredientsByGridSlot,
  ingredientTooltipNotes,
  machineCanProcessVoltage,
  propagateOreMachineCapabilities,
  recipeCrafterId,
  ingredientGroupLabel,
  recipeItemInputLabel,
  recipeTypeCrafters,
  recipeTypeIconId,
  recipeTypeMachineCapabilities,
} from '../src/lib/recipes/recipePresentation';

const type = {
  singleblocks: [{ id: 'machine:lv' }, { id: 'machine:mv' }, { id: 'machine:hv' }],
  multiblocks: [{ id: 'machine:large' }],
  defaultCrafter: { id: 'machine:lv' },
};

describe('recipe presentation parity', () => {
  it('exposes exact quantities and chances in recipe tooltips', () => {
    expect(ingredientTooltipNotes({ id: 'dust', amount: 1_150_554_420 }, false, true)).toEqual([
      'Count: 1,150,554,420',
    ]);
    expect(
      ingredientTooltipNotes({ id: 'fluid', amount: 32_000_000, chance: 0.125 }, true, true),
    ).toEqual(['Amount: 32,000,000 L', 'Chance: 12.5%']);
    expect(ingredientTooltipNotes({ id: 'tool', amount: 0 }, false, false)).toEqual([
      'Not consumed',
    ]);
  });
  it('uses tiered singleblocks for cards and the default crafter for tabs', () => {
    expect(recipeCrafterId(type, 2)).toBe('machine:hv');
    expect(recipeCrafterId(type, 8)).toBe('machine:lv');
    expect(recipeTypeIconId(type)).toBe('machine:lv');
  });

  it('lists category crafters in exporter order without duplicate defaults', () => {
    expect(recipeTypeCrafters(type)).toEqual([
      { id: 'machine:lv', role: 'singleblock' },
      { id: 'machine:mv', role: 'singleblock' },
      { id: 'machine:hv', role: 'singleblock' },
      { id: 'machine:large', role: 'multiblock' },
    ]);
    expect(
      recipeTypeCrafters({
        singleblocks: [],
        multiblocks: [],
        defaultCrafter: { id: 'machine:fallback' },
      }),
    ).toEqual([{ id: 'machine:fallback', role: 'default' }]);
  });

  it('maps machine tiers to their recipe voltage ceilings', () => {
    expect(recipeTypeMachineCapabilities(type)).toEqual([
      { id: 'machine:lv', maxVoltageTier: 0 },
      { id: 'machine:mv', maxVoltageTier: 1 },
      { id: 'machine:hv', maxVoltageTier: 2 },
      { id: 'machine:large' },
    ]);
    expect(machineCanProcessVoltage({ maxVoltageTier: 2 }, 1)).toBe(true);
    expect(machineCanProcessVoltage({ maxVoltageTier: 2 }, 3)).toBe(false);
    expect(machineCanProcessVoltage({}, 12)).toBe(true);
  });

  it('propagates machine categories through overlapping ore dictionaries', () => {
    const capabilities = propagateOreMachineCapabilities(
      new Map([
        [
          'machine:canonical',
          [
            {
              recipeTypeId: 'crafting',
              recipeTypeName: 'Crafting',
              recipeShards: ['crafting-0'],
            },
          ],
        ],
      ]),
      [
        { id: 'o:craftingTable', itemIds: ['machine:canonical', 'machine:alternate'] },
        { id: 'o:workbench', itemIds: ['machine:alternate', 'machine:third'] },
      ],
    );

    expect(capabilities.get('machine:alternate')?.[0].recipeTypeId).toBe('crafting');
    expect(capabilities.get('machine:third')?.[0].recipeTypeId).toBe('crafting');
    expect(capabilities.get('o:craftingTable')?.[0].recipeShards).toEqual(['crafting-0']);
  });

  it('preserves unrestricted multiblock voltage after MessagePack serialization', () => {
    const capability = decode(encode({ maxVoltageTier: undefined })) as { maxVoltageTier: null };
    expect(capability.maxVoltageTier).toBeNull();
    expect(machineCanProcessVoltage(capability, 0)).toBe(true);
    expect(machineCanProcessVoltage(capability, 12)).toBe(true);
    expect(machineCanProcessVoltage({ maxVoltageTier: 0 }, 1)).toBe(false);
    const propagated = propagateOreMachineCapabilities(
      new Map([
        [
          'machine:limited',
          [
            {
              recipeTypeId: 'tower',
              recipeTypeName: 'Tower',
              recipeShards: ['tower'],
              maxVoltageTier: 0,
            },
          ],
        ],
        [
          'machine:unlimited',
          [
            {
              recipeTypeId: 'tower',
              recipeTypeName: 'Tower',
              recipeShards: ['tower'],
              maxVoltageTier: null,
            },
          ],
        ],
      ]),
      [{ id: 'o:tower', itemIds: ['machine:limited', 'machine:unlimited'] }],
    );
    expect(machineCanProcessVoltage(propagated.get('machine:limited')![0]!, 12)).toBe(true);
  });

  it('only labels actual crafting types as shaped or shapeless', () => {
    expect(recipeItemInputLabel('Crafting (Shaped)', false, { columns: 3, rows: 3 })).toBe(
      '3 × 3 shaped',
    );
    expect(recipeItemInputLabel('Crafting (Shapeless)', true, { columns: 3, rows: 3 })).toBe(
      'Shapeless',
    );
    expect(recipeItemInputLabel('Assembler', true, { columns: 3, rows: 3 })).toBe('Items');
  });

  it('preserves gaps and omits service slots outside the declared NEI grid', () => {
    const visible = ingredientsByGridSlot(
      [
        { id: 'first', slot: 0 },
        { id: 'gap-after', slot: 2 },
        { id: 'service', slot: 6 },
      ],
      { columns: 3, rows: 2 },
    );
    expect([...visible.entries()]).toEqual([
      [0, { id: 'first', slot: 0 }],
      [2, { id: 'gap-after', slot: 2 }],
    ]);
  });

  it('keeps a 2,000-recipe result bounded to one mounted page', () => {
    const recipes = Array.from({ length: 2_254 }, (_, index) => ({ id: `recipe-${index}` }));
    expect(boundedPage(recipes, 0, 20)).toHaveLength(20);
    expect(boundedPage(recipes, 112, 20)).toHaveLength(14);
  });
});

describe('ingredient group labels', () => {
  it('never exposes anonymous group hashes', () => {
    const label = ingredientGroupLabel(
      { id: 'i:a', ingredientGroupId: 'g:ig~P0lsOOTDOhOe0ekx2AxcmQ==' },
      'Steel Plate',
      1,
      2,
    );
    expect(label).toBe('Any of several items, showing Steel Plate, alternative 2 of 2');
  });

  it('names ore dictionary and resolved groups', () => {
    expect(
      ingredientGroupLabel({ id: 'i:a', ingredientGroupId: 'o:plateSteel' }, 'Steel Plate', 0, 3),
    ).toBe('Ore dictionary plateSteel, showing Steel Plate, alternative 1 of 3');
    expect(
      ingredientGroupLabel(
        { id: 'i:a', ingredientGroupId: 'g:x', ingredientGroupName: 'Any Steel Plate' },
        'Steel Plate',
        0,
        2,
      ),
    ).toBe('Any Steel Plate, showing Steel Plate, alternative 1 of 2');
  });
});
