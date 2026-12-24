import { decode } from '@msgpack/msgpack';
import { decompress, fetchJsonNetworkFirst, fetchVerified } from '../dataset/datasetAssets';
import type { SpecialRecord, SpecialRepository, SpecialViewType } from '../special/specialData';
import type { RecipeView } from '../types';
import {
  VarintReader,
  type MultiblockData,
  type MultiblockIndex,
  type MultiblockSprite,
  type MultiblockVersions,
} from './format';
import type { TextureLayers } from './renderer';
import { Structure } from './structure';

const MULTIBLOCK_CATEGORY = 'multiblock';

/** What a record of the tab opens with. */
export interface MultiblockPayload extends Record<string, unknown> {
  multiblock: number;
  /** The tier of the item the tab was opened from, and the channels it is for. */
  tier: number;
  channels: string[];
}

export function isMultiblockView(viewType: string): boolean {
  return viewType.startsWith('nei-blockrenderer6343.');
}

/** Textures are square and grow by whole factors, so pixels stay pixels. */
function copyScaled(
  source: Uint8ClampedArray,
  from: { left: number; top: number; stride: number; size: number },
  target: Uint8Array,
  offset: number,
  size: number,
): void {
  const scale = size / from.size;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const at =
        ((from.top + Math.floor(y / scale)) * from.stride + from.left + Math.floor(x / scale)) * 4;
      target.set(source.subarray(at, at + 4), offset + (y * size + x) * 4);
    }
}

export class MultiblockRepository implements SpecialRepository {
  readonly specialViewTypes: SpecialViewType[];
  private readonly uses = new Map<string, MultiblockPayload[]>();
  private readonly structures = new Map<number, Promise<Structure>>();
  private readonly sheets = new Map<number, Promise<ImageData>>();

  constructor(
    readonly index: MultiblockIndex,
    private readonly indexUrl: string,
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
    const reader = new VarintReader(index.items);
    while (!reader.done) {
      const goods = index.goods[reader.read()]!;
      this.uses.set(
        goods,
        Array.from({ length: reader.read() }, () => ({
          multiblock: reader.read(),
          tier: reader.read(),
          channels: Array.from({ length: reader.read() }, () => index.channels[reader.read()]!),
        })),
      );
    }
    // The controller opens its own multiblock only.
    for (const [multiblock, { controller }] of index.multiblocks.entries()) {
      const id = index.goods[controller]!;
      const own = this.uses.get(id)?.find((use) => use.multiblock === multiblock);
      this.uses.set(id, [own ?? { multiblock, tier: 0, channels: [] }]);
    }
  }

  private usesFor(goodsId: string, viewType: string): MultiblockPayload[] {
    return (this.uses.get(goodsId) ?? []).filter(
      ({ multiblock }) => `nei-${this.index.multiblocks[multiblock]!.handler}` === viewType,
    );
  }

  countFor(goodsId: string, _view: RecipeView, viewType: string): number {
    return this.usesFor(goodsId, viewType).length;
  }

  private record(payload: MultiblockPayload): SpecialRecord {
    const { name, contents } = this.index.multiblocks[payload.multiblock]!;
    return {
      id: `multiblock:${payload.multiblock}`,
      category: MULTIBLOCK_CATEGORY,
      title: name,
      searchText: contents
        .flatMap((goods) => this.nameOf(this.index.goods[goods]!) ?? [])
        .join(' '),
      payload,
      order: payload.multiblock,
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

  /** One download per multiblock and visit. A failed one can be tried again. */
  structure(multiblock: number): Promise<Structure> {
    return this.once(this.structures, multiblock, async () => {
      const { part } = this.index.multiblocks[multiblock]!;
      const bytes = await decompress(await fetchVerified(part, this.indexUrl));
      const data = decode(bytes) as MultiblockData;
      if (data.schemaVersion !== 1) throw new Error('This multiblock needs a newer app');
      return new Structure(data);
    });
  }

  private once<T>(loads: Map<number, Promise<T>>, key: number, load: () => Promise<T>): Promise<T> {
    let pending = loads.get(key);
    if (!pending) {
      pending = load();
      loads.set(key, pending);
      void pending.catch(() => loads.delete(key));
    }
    return pending;
  }

  private sheet(number: number): Promise<ImageData> {
    return this.once(this.sheets, number, async () => {
      const bytes = await fetchVerified(this.index.sheets[number]!, this.indexUrl);
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(bytes)]), {
        premultiplyAlpha: 'none',
        colorSpaceConversion: 'none',
      });
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      return context.getImageData(0, 0, canvas.width, canvas.height);
    });
  }

  /** The textures of a multiblock, followed by those that mark blocks. */
  async textures(sprites: readonly MultiblockSprite[]): Promise<TextureLayers> {
    const sheets = new Map<number, ImageData>();
    await Promise.all(
      [...new Set(sprites.map(({ sheet }) => sheet))].map(async (sheet) =>
        sheets.set(sheet, await this.sheet(sheet)),
      ),
    );
    const size = Math.max(...sprites.map(({ sheet }) => this.index.sheets[sheet]!.cell));
    const count = sprites.reduce((total, { frames }) => total + frames, 0);
    const pixels = new Uint8Array(size * size * 4 * count);
    const first: number[] = [];
    let layer = 0;
    for (const { sheet, cell, frames } of sprites) {
      const { columns, cell: cellSize } = this.index.sheets[sheet]!;
      const { data, width } = sheets.get(sheet)!;
      first.push(layer);
      for (let frame = 0; frame < frames; frame++) {
        const at = cell + frame;
        const left = (at % columns) * cellSize;
        const top = Math.floor(at / columns) * cellSize;
        const from = { left, top, stride: width, size: cellSize };
        copyScaled(data, from, pixels, layer++ * size * size * 4, size);
      }
    }
    return { size, count, pixels, first };
  }
}

const loads = new Map<string, Promise<{ index: MultiblockIndex; url: string } | undefined>>();

async function loadIndex(gtnhVersion: string) {
  const url = new URL(`${import.meta.env.BASE_URL}multiblocks/versions.json`, location.href).href;
  const { value } = await fetchJsonNetworkFirst<MultiblockVersions>(
    url,
    'multiblock-versions',
    400,
  );
  const root = value.versions.find((version) => version.gtnhVersion === gtnhVersion)?.root;
  if (!root) return undefined;
  const index = decode(await decompress(await fetchVerified(root, url))) as MultiblockIndex;
  if (index.schemaVersion !== 1) throw new Error('The multiblocks need a newer app');
  return { index, url };
}

/** The multiblocks of a game version, or nothing for versions without them. */
export async function loadMultiblocks(
  gtnhVersion: string,
  nameOf: (goodsId: string) => string | undefined,
): Promise<MultiblockRepository | undefined> {
  let pending = loads.get(gtnhVersion);
  if (!pending) {
    pending = loadIndex(gtnhVersion);
    loads.set(gtnhVersion, pending);
    void pending.catch(() => loads.delete(gtnhVersion));
  }
  const loaded = await pending;
  return loaded && new MultiblockRepository(loaded.index, loaded.url, nameOf);
}
