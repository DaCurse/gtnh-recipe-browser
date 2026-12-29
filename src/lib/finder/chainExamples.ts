/** What the guide shows. It has no input, and comes from an ore or from fusion. */
export const GUIDE_EXAMPLE = 'i:gregtech:gt.metaitem.01:2043';

export const EXAMPLES: ReadonlyArray<{ input?: string; output: string }> = [
  // Many routes from one ore.
  { input: 'i:gregtech:gt.metaitem.03:5520', output: 'i:gregtech:gt.metaitem.01:2070' },
  // One that surprises.
  { input: 'i:minecraft:potato:0', output: 'f:gregtech:molten.epoxid' },
  { output: GUIDE_EXAMPLE },
];
