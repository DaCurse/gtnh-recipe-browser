import { GUIDE_EXAMPLE } from '../finder/chainExamples';

interface News {
  title: string;
  text: string;
  /** What the address of a page that shows it says. */
  address: string;
}

const ELECTRIC_BLAST_FURNACE = 'item=i:gregtech:gt.blockmachines:1000';

/**
 * What changed for players, newest first. Add a line at the top in the release that brings the change. Every new line
 * shows the dot again.
 */
export const NEWS: ReadonlyArray<{ month: string; news: readonly News[] }> = [
  {
    month: 'January 2027',
    news: [
      {
        title: 'Recipe Chain',
        text: 'Finds more relevant routes. Leave the input empty to see what you can start from.',
        address: `page=finder&finder-mode=chain&output=${GUIDE_EXAMPLE}`,
      },
      {
        title: 'Loot bags',
        text: 'See what a bag gives with Fortune III. Added because of your feedback.',
        address:
          'item=i:enhancedlootbags:lootbag:7:30432707a57aba8767c24267c361cc8ce7763da0&view=usages&special=loot-bag',
      },
    ],
  },
  {
    month: 'December 2026',
    news: [
      {
        title: 'Mobs in 3D',
        text: 'Mob Info shows the mobs that drop an item as the game does.',
        address: 'item=i:minecraft:bone:0&view=recipes&special=mob-info',
      },
      {
        title: 'Multiblocks in 3D',
        text: 'Turn a multiblock and look at it layer by layer.',
        address: `${ELECTRIC_BLAST_FURNACE}&view=recipes&special=nei-blockrenderer6343.integration.gregtech.GTNEIMultiblockHandler`,
      },
      {
        title: 'Machine recipes',
        text: 'Usages of a machine list every recipe it runs.',
        address: 'item=i:gregtech:gt.blockmachines:421&view=usages',
      },
      {
        title: 'Compare versions',
        text: 'The clock below an item shows what changed between GTNH versions.',
        address: `${ELECTRIC_BLAST_FURNACE}&view=recipes`,
      },
    ],
  },
  {
    month: 'November 2026',
    news: [
      {
        title: 'Blocks by color',
        text: 'Search for ~red to find red blocks.',
        address: 'page=items&search=~red',
      },
    ],
  },
];
