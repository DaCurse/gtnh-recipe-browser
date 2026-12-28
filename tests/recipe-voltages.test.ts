import { describe, expect, it } from 'vitest';
import type { DatasetManifest } from '../src/lib/dataset/datasetSchema';
import { chainGraphOf } from '../src/lib/dataset/store/storeCatalog';
import { voltagesPart } from '../tools/shared-store/partValues';

describe('the voltages of recipes', () => {
  it('stores them as runs and finds the same ones again', async () => {
    const shards = [[0, 0, 7, undefined], [], [5, 5]];
    const part = await voltagesPart(shards, (tiers) =>
      Promise.resolve({
        recipes: tiers.map((voltageTier) => ({
          gt: voltageTier === undefined ? null : { voltageTier },
        })),
      }),
    );
    expect(part.shards).toEqual([
      [
        { tier: 0, count: 2 },
        { tier: 7, count: 1 },
        { tier: 0, count: 1 },
      ],
      [],
      [{ tier: 5, count: 2 }],
    ]);
    const recipe = { inputs: ['ore'], outputs: ['dust'], tools: [] };
    const chains = { groups: [], shards: shards.map((tiers) => tiers.map(() => recipe)) };
    const manifest = {
      recipeShards: shards.map((_, index) => ({ id: `${index}`, recipeTypeId: 'macerator' })),
    } as unknown as DatasetManifest;
    const tiers = chainGraphOf(chains, manifest, undefined, undefined, undefined, part).tiers;
    expect(tiers).toEqual([0, 0, 7, 0, 5, 5]);
    expect(chainGraphOf(chains, manifest).tiers).toBeUndefined();
  });
});
