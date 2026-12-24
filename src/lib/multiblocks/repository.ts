import type { SpecialRecord, SpecialRepository, SpecialViewType } from '../special/specialData';
import type { RecipeView } from '../types';
import {
  FRAMES_PART,
  LIBRARY_PART,
  MULTIBLOCKS_PART,
  structuresPart,
  TEXTURES_PART,
  type MultiblockFrames,
  type MultiblockIndex,
  type MultiblockLibrary,
  type MultiblockStructures,
  type MultiblockTextures,
  type MultiblockUse,
} from './format';
import type { SpriteFrames, TextureLayers } from './renderer';
import { Structure } from './structure';

const MULTIBLOCK_CATEGORY = 'multiblock';

/** Reads a part of the dataset, or nothing if this version doesn't have it. */
export type PartReader = <T>(key: string) => Promise<T | undefined>;

/** What a record of the tab opens with. */
export type MultiblockPayload = MultiblockUse & Record<string, unknown>;

export function isMultiblockView(viewType: string): boolean {
  return viewType.startsWith('nei-blockrenderer6343.');
}

/** Textures are square and grow by whole factors, so pixels stay pixels. */
function scaled(pixels: readonly number[], from: number, to: number): Uint32Array {
  const scale = to / from;
  return Uint32Array.from(
    { length: to * to },
    (_, at) =>
      pixels[Math.floor(Math.floor(at / to) / scale) * from + Math.floor((at % to) / scale)]!,
  );
}

export class MultiblockRepository implements SpecialRepository {
  readonly specialViewTypes: SpecialViewType[];
  private readonly uses: Map<string, MultiblockUse[]>;
  /** One download per visit. A failed one can be tried again. */
  private readonly loads = new Map<string, Promise<unknown>>();

  constructor(
    private readonly index: MultiblockIndex,
    private readonly read: PartReader,
    private readonly nameOf: (goodsId: string) => string | undefined,
  ) {
    const counts = new Map<string, number>();
    for (const { handler } of index.multiblocks)
      counts.set(handler, (counts.get(handler) ?? 0) + 1);
    this.specialViewTypes = [...counts].map(([handler, recordCount]) => ({
      id: `nei-${handler}`,
      label: 'Multiblock Structure',
      category: MULTIBLOCK_CATEGORY,
      recordCount,
    }));
    this.uses = new Map(index.items.map(({ goods, uses }) => [goods, uses]));
    // The controller opens its own multiblock only.
    for (const [multiblock, { controller }] of index.multiblocks.entries()) {
      const own = this.uses.get(controller)?.find((use) => use.multiblock === multiblock);
      this.uses.set(controller, [own ?? { multiblock, tier: 0, channels: [] }]);
    }
  }

  private usesFor(goodsId: string, viewType: string): MultiblockUse[] {
    return (this.uses.get(goodsId) ?? []).filter(
      ({ multiblock }) => `nei-${this.index.multiblocks[multiblock]!.handler}` === viewType,
    );
  }

  countFor(goodsId: string, _view: RecipeView, viewType: string): number {
    return this.usesFor(goodsId, viewType).length;
  }

  private record(use: MultiblockUse): SpecialRecord {
    const { name, contents } = this.index.multiblocks[use.multiblock]!;
    return {
      id: `multiblock:${use.multiblock}`,
      category: MULTIBLOCK_CATEGORY,
      title: name,
      searchText: contents.flatMap((goods) => this.nameOf(goods) ?? []).join(' '),
      payload: { ...use },
      order: use.multiblock,
    };
  }

  specialFor(goodsId: string, _view: RecipeView, viewType: string): Promise<SpecialRecord[]> {
    return Promise.resolve(this.usesFor(goodsId, viewType).map((use) => this.record(use)));
  }

  specialForAll(_view: RecipeView, viewType: string): Promise<SpecialRecord[]> {
    return Promise.resolve(
      this.index.multiblocks.flatMap(({ handler }, multiblock) =>
        `nei-${handler}` === viewType ? [this.record({ multiblock, tier: 0, channels: [] })] : [],
      ),
    );
  }

  private part<T>(key: string): Promise<T> {
    let pending = this.loads.get(key) as Promise<T> | undefined;
    if (!pending) {
      pending = this.read<T>(key).then((value) => {
        if (value === undefined) throw new Error(`This version has no part ${key}`);
        return value;
      });
      this.loads.set(key, pending);
      void pending.catch(() => this.loads.delete(key));
    }
    return pending;
  }

  async structure(multiblock: number): Promise<Structure> {
    const { group, controller } = this.index.multiblocks[multiblock]!;
    const [library, { structures }] = await Promise.all([
      this.part<MultiblockLibrary>(LIBRARY_PART),
      this.part<MultiblockStructures>(structuresPart(group)),
    ]);
    return new Structure(
      structures.find((data) => data.controller === controller)!,
      library,
    );
  }

  /** The textures of a multiblock, followed by those that mark blocks. */
  async textures({ sprites, library }: Structure): Promise<TextureLayers> {
    const { pictures } = await this.part<MultiblockTextures>(TEXTURES_PART);
    const { hovered, selected, both } = library.marks;
    const shown = [...sprites, hovered, selected, both];
    const size = Math.max(...shown.map((sprite) => library.sprites[sprite]!.size));
    const pixels = new Uint32Array(size * size * shown.length);
    for (const [layer, sprite] of shown.entries())
      pixels.set(
        scaled(pictures[sprite]!, library.sprites[sprite]!.size, size),
        layer * size * size,
      );
    return { size, count: shown.length, pixels: new Uint8Array(pixels.buffer) };
  }

  /** The pictures of textures that move, by their position in the structure. */
  async frames({ sprites, library }: Structure, { size }: TextureLayers): Promise<SpriteFrames[]> {
    const all = new Map(
      (await this.part<MultiblockFrames>(FRAMES_PART)).sprites.map(({ sprite, frames }) => [
        sprite,
        frames,
      ]),
    );
    return sprites.flatMap((sprite, layer) => {
      const { animation, size: from } = library.sprites[sprite]!;
      if (!animation) return [];
      const frames = all.get(sprite)!;
      return {
        layer,
        animation,
        picture: (frame) => new Uint8Array(scaled(frames[frame]!, from, size).buffer),
      };
    });
  }
}

/** The items that open a multiblock of their own, with the tab it has. */
export async function loadControllers(read: PartReader): Promise<ReadonlyMap<string, string>> {
  const index = await read<MultiblockIndex>(MULTIBLOCKS_PART);
  return new Map(
    index?.multiblocks.map(({ controller, handler }) => [controller, `nei-${handler}`]),
  );
}

/** The multiblocks of a version, or nothing for versions without them. */
export async function loadMultiblocks(
  read: PartReader,
  nameOf: (goodsId: string) => string | undefined,
): Promise<MultiblockRepository | undefined> {
  const index = await read<MultiblockIndex>(MULTIBLOCKS_PART);
  return index && new MultiblockRepository(index, read, nameOf);
}
