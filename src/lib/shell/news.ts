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
        title: 'Recipe Chain revamp',
        text: 'Much better routes and inputs are optional now',
        address: `page=finder&finder-mode=chain&output=${GUIDE_EXAMPLE}`,
      },
      {
        title: 'Fortune III loot bags',
        text: 'Thanks to whoever sent the feedback',
        address:
          'item=i:enhancedlootbags:lootbag:7:30432707a57aba8767c24267c361cc8ce7763da0&view=usages&special=loot-bag',
      },
    ],
  },
  {
    month: 'December 2026',
    news: [
      {
        title: '3D mobs',
        text: 'In Mob Info and quests',
        address: 'item=i:minecraft:bone:0&view=recipes&special=mob-info',
      },
      {
        title: '3D multiblocks',
        text: 'Same preview as in NEI',
        address: `${ELECTRIC_BLAST_FURNACE}&view=recipes&special=nei-blockrenderer6343.integration.gregtech.GTNEIMultiblockHandler`,
      },
      {
        title: 'Machine recipes in Usages',
        text: 'No more separate Machine Usages tab',
        address: 'item=i:gregtech:gt.blockmachines:421&view=usages',
      },
      {
        title: 'Version comparison',
        text: 'Clock icon under any item',
        address: `${ELECTRIC_BLAST_FURNACE}&view=recipes`,
      },
    ],
  },
  {
    month: 'November 2026',
    news: [
      {
        title: 'Block color search',
        text: 'Try ~red',
        address: 'page=items&search=~red',
      },
    ],
  },
];
