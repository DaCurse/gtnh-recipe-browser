import type { RecipeConstraints } from './recipeFinder';

export type ChainSide = 'inputs' | 'through' | 'outputs';

/** Puts an item from a recipe chain on one side of the search, and takes it off the others. */
export function placeIngredient(
  constraints: RecipeConstraints,
  side: ChainSide,
  id: string,
): RecipeConstraints {
  const others = (ids: readonly string[]) => ids.filter((other) => other !== id);
  const inputs = others(constraints.inputs);
  const outputs = others(constraints.outputs);
  const through = constraints.through === id ? undefined : constraints.through;
  if (side === 'through') return { inputs, through: id, outputs };
  if (side === 'inputs') return { inputs: [...inputs, id], through, outputs };
  // Without an input, only a single output can be looked for.
  return { inputs, through, outputs: inputs.length ? [...outputs, id] : [id] };
}
