import { materializeIngredient } from '../items/oreDictionary';
import {
  formatGtMetadata,
  hasRelevantPower,
  machinePower,
  printsPower,
  voltageTierName,
} from './recipeMetadata';
import { recipeCrafterId, recipeTypeCrafters, recipeTypeIconId } from './recipePresentation';
import type {
  PackedIngredientGroup,
  PackedOreDictionary,
  PackedRecipe,
  PackedRecipeType,
} from '../dataset/datasetSchema';
import type { GridDimensions, Recipe } from '../types';

/** As GregTech prints it: ticks up to one second, then seconds however long it takes. */
function duration(ticks: number): string {
  if (ticks <= 20) return `${ticks} ticks`;
  return `${(ticks / 20).toLocaleString('en-US', { maximumFractionDigits: 2 })} seconds`;
}

function amount(value: number): string {
  if (value >= 1_000_000_000) return `${Number((value / 1_000_000_000).toFixed(2))}B EU`;
  if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(2))}M EU`;
  if (value >= 1_000) return `${Number((value / 1_000).toFixed(2))}k EU`;
  return `${value} EU`;
}

function power(value: number): string {
  return amount(value).replace(/ EU$/, ' EU/t');
}

type Dimensions = PackedRecipeType['dimensions'];

/**
 * A recipe type declares the slots its machine normally shows, but some recipes
 * hold more: a Void Miner page has hundreds of outputs, and fuels come as cells
 * although their page declares only a fluid. Grow the grid instead of leaving
 * an ingredient out, and let the cells replace a fluid grid they don't use.
 */
export function recipeDimensions(recipe: PackedRecipe, declared: Dimensions): Dimensions {
  const needed = (list: PackedRecipe['inputs'], fluid: boolean) =>
    Math.max(
      0,
      ...list.filter((io) => (io.kind === 'fluid') === fluid).map((io) => (io.slot ?? 0) + 1),
    );
  const fit = (grid: GridDimensions, cells: number): GridDimensions => {
    if (cells <= grid.columns * grid.rows) return grid;
    const columns = grid.columns || Math.min(cells, 3);
    return { columns, rows: Math.ceil(cells / columns) };
  };
  const side = (list: PackedRecipe['inputs'], items: GridDimensions, fluids: GridDimensions) => {
    const itemCells = needed(list, false);
    const fluidCells = needed(list, true);
    const replaced = itemCells > 0 && fluidCells === 0 && items.columns * items.rows === 0;
    return [
      fit(items, itemCells),
      replaced ? { columns: 0, rows: 0 } : fit(fluids, fluidCells),
    ] as const;
  };
  const [itemInputs, fluidInputs] = side(recipe.inputs, declared.itemInputs, declared.fluidInputs);
  const [itemOutputs, fluidOutputs] = side(
    recipe.outputs,
    declared.itemOutputs,
    declared.fluidOutputs,
  );
  return { itemInputs, fluidInputs, itemOutputs, fluidOutputs };
}

export function materializeRecipe(
  recipe: PackedRecipe,
  order: number,
  recipeTypes: ReadonlyMap<string, PackedRecipeType>,
  ingredientGroups: ReadonlyMap<string, PackedOreDictionary | PackedIngredientGroup>,
  gtnhVersion?: string,
): Recipe {
  const type = recipeTypes.get(recipe.recipeTypeId);
  if (!type) throw new Error(`Unknown recipe type ${recipe.recipeTypeId}`);
  const convert = (io: PackedRecipe['inputs'][number]) =>
    materializeIngredient(io, ingredientGroups);
  const gt = recipe.gt;
  const powerInfo = hasRelevantPower(gt) && printsPower(type.name) ? gt : null;
  // Coke Ovens and the like take time but no power. Fuels store their burn time here.
  const unpoweredTime =
    gt?.voltage === 0 &&
    gt.durationTicks > 1 &&
    !gt.metadata.some((metadata) => metadata.key === 'fuel_value')
      ? gt.durationTicks
      : undefined;
  const machine =
    gt && powerInfo
      ? machinePower(
          type.name,
          gt,
          recipe.outputs.map((output) => output.goodsId),
          recipe.inputs.filter((input) => input.kind === 'fluid').length,
        )
      : undefined;
  const euPerTick = machine?.perTick ?? (powerInfo && powerInfo.voltage * powerInfo.amperage);
  const totalEu =
    machine?.total ??
    (powerInfo && powerInfo.voltage * powerInfo.amperage * powerInfo.durationTicks);
  const voltageTier = machine ? machine.voltageTier : powerInfo?.voltageTier;
  const ticks = machine ? machine.durationTicks : (powerInfo?.durationTicks ?? unpoweredTime);
  return {
    id: recipe.id,
    type: type.name,
    typeId: type.id,
    ...(recipe.neiHandlerId ? { neiHandlerId: recipe.neiHandlerId } : {}),
    gtnhVersion,
    inputs: recipe.inputs.map(convert),
    outputs: recipe.outputs.map(convert),
    layout: { ...recipeDimensions(recipe, type.dimensions), shapeless: type.shapeless },
    duration: ticks === undefined ? undefined : duration(ticks),
    voltage: voltageTier === undefined ? undefined : voltageTierName(voltageTier),
    voltageExact: powerInfo ? `${powerInfo.voltage.toLocaleString('en-US')} V` : undefined,
    amperage:
      powerInfo && !machine && powerInfo.amperage !== 1 ? `${powerInfo.amperage} A` : undefined,
    eu: totalEu === null ? undefined : amount(totalEu),
    euExact: totalEu === null ? undefined : `${totalEu.toLocaleString('en-US')} EU`,
    euPerTick: euPerTick === null ? undefined : power(euPerTick),
    euPerTickExact: euPerTick === null ? undefined : `${euPerTick.toLocaleString('en-US')} EU/t`,
    ...(machine ? { powerLabels: machine.labels } : {}),
    metadata: gt
      ? [
          ...(machine?.lines ?? []),
          ...gt.metadata
            .map((metadata) =>
              formatGtMetadata(metadata, {
                recipeType: type.name,
                voltageTier: gt.voltageTier,
                itemFuel:
                  /^(?:Magic Energy Converter|Naquadah Reactor)/.test(type.name) ||
                  recipe.inputs.some((input) => input.goodsId.startsWith('o:dust')),
              }),
            )
            .filter((line): line is string => line !== null),
        ]
      : undefined,
    crafterId: recipeCrafterId(type, gt?.voltageTier),
    crafters: recipeTypeCrafters(type),
    typeIconId: recipeTypeIconId(type),
    circuitConflicts: gt?.circuitConflicts,
    specialValue: gt?.specialValue,
    order,
  };
}
