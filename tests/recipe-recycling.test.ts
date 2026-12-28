import { describe, expect, it } from 'vitest';
import type { DatasetManifest } from '../src/lib/dataset/datasetSchema';
import { chainGraphOf } from '../src/lib/dataset/store/storeCatalog';
import { recyclingPart } from '../tools/shared-store/partValues';

const MACERATOR = 'gt.recipe.macerator';
const RECYCLING = 'gt.recipe.category.macerator_recycling';

describe('recipes that NEI lists as recycling', () => {
  it('stores them as runs and finds the same ones again', async () => {
    const shards = [
      [MACERATOR, RECYCLING, RECYCLING, undefined, RECYCLING],
      [MACERATOR],
      [RECYCLING, MACERATOR],
    ];
    const part = await recyclingPart(shards, (handlers) =>
      Promise.resolve({ recipes: handlers.map((neiHandlerId) => ({ neiHandlerId })) }),
    );
    expect(part.shards).toEqual([
      [
        { skip: 1, count: 2 },
        { skip: 1, count: 1 },
      ],
      [],
      [{ skip: 0, count: 1 }],
    ]);
    const recipe = { inputs: ['bucket'], outputs: ['dust'], tools: [] };
    const chains = { groups: [], shards: shards.map((handlers) => handlers.map(() => recipe)) };
    const manifest = {
      recipeShards: shards.map((_, index) => ({ id: `${index}`, recipeTypeId: 'macerator' })),
    } as unknown as DatasetManifest;
    expect(chainGraphOf(chains, manifest, undefined, undefined, part).recycling).toEqual([
      1, 2, 4, 6,
    ]);
    expect(chainGraphOf(chains, manifest).recycling).toBeUndefined();
  });
});
