/**
 * Whether NEI lists a recipe under one of its categories for recycling, such as
 * `gt.recipe.category.macerator_recycling`. They hold what melts or grinds finished things down
 * again, and also what only gives a material another shape, such as clay ground to dust.
 */
export const isRecycling = (neiHandlerId: string | undefined) =>
  neiHandlerId !== undefined && /_recycling$/.test(neiHandlerId);
