import { GUIDE_EXAMPLE } from '../finder/chainExamples';

interface News {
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
        text: 'Reworked Recipe Chain',
        address: `page=finder&finder-mode=chain&output=${GUIDE_EXAMPLE}`,
      },
      {
        text: 'Added Fortune III drops to loot bags',
        address:
          'item=i:enhancedlootbags:lootbag:7:30432707a57aba8767c24267c361cc8ce7763da0&view=usages&special=loot-bag',
      },
      {
        text: 'Added in-game machine layouts to every 2.9 version',
        address: 'item=i:gregtech:gt.metaitem.01:32619&view=recipes',
      },
    ],
  },
  {
    month: 'December 2026',
    news: [
      {
        text: 'Added 3D mobs to Mob Info and quests',
        address: 'item=i:minecraft:bone:0&view=recipes&special=mob-info',
      },
      {
        text: 'Added 3D multiblocks',
        address: `${ELECTRIC_BLAST_FURNACE}&view=recipes&special=nei-blockrenderer6343.integration.gregtech.GTNEIMultiblockHandler`,
      },
      {
        text: 'Merged Machine Usages into Usages',
        address: 'item=i:gregtech:gt.blockmachines:421&view=usages',
      },
      {
        text: 'Added version comparison for items and quests',
        address: `${ELECTRIC_BLAST_FURNACE}&view=recipes`,
      },
    ],
  },
  {
    month: 'November 2026',
    news: [
      {
        text: 'Added block search by color (~red)',
        address: 'page=items&search=~red',
      },
    ],
  },
];
