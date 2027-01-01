import type { RecipeConstraints } from './recipeFinder';

export type ChainSide = 'inputs' | 'through' | 'outputs';

/**
 * Puts an item on one side of a recipe chain. One that was on another side moves, and trades
 * places with the other item where only one fits.
 */
export function placeIngredient(
  constraints: RecipeConstraints,
  side: ChainSide,
  id: string,
): RecipeConstraints {
  const sides = {
    inputs: constraints.inputs.filter((other) => other !== id),
    through: constraints.through && constraints.through !== id ? [constraints.through] : [],
    outputs: constraints.outputs.filter((other) => other !== id),
  };
  const from = (['inputs', 'through', 'outputs'] as const).find((other) =>
    [constraints[other]].flat().includes(id),
  );
  // Without an input, only a single output can be looked for.
  const single = side === 'through' || (side === 'outputs' && !sides.inputs.length);
  const replaced = single ? sides[side] : [];
  sides[side] = [...(single ? [] : sides[side]), id];
  if (from) sides[from] = [...sides[from], ...replaced];
  return { inputs: sides.inputs, through: sides.through[0], outputs: sides.outputs };
}
