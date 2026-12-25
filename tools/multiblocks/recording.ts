/** Reads what the game recorded about its multiblocks. */
import { encode } from '@msgpack/msgpack';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  FRAMES_PART,
  LIBRARY_PART,
  TEXTURES_PART,
  type MultiblockLibrary,
} from '../../src/lib/multiblocks/format';
import { differencesOf, type Difference } from './differences';
import { MultiblockPacker } from './pack';
import { RECORDING_FORMAT, type RawIndex, type RawMultiblock, type RawSprite } from './raw';
import { joinTextures, readTexture } from './textures';

/** Textures of similar blocks have the same names in other folders. 10 comes after 9. */
const byName = (left: RawSprite, right: RawSprite) =>
  left.name.localeCompare(right.name, 'en', { numeric: true });

const readJson = async <T>(path: string): Promise<T> =>
  JSON.parse(await readFile(path, 'utf8')) as T;

export interface MultiblockReport {
  multiblocks: Array<{
    name: string;
    handler: string;
    controller: string;
    /** Blocks whose place stays empty. */
    invisible: string[];
  }>;
  /** Settings of all sliders together that were recorded. */
  states: number;
  /** Every item they show, which the dataset has to keep even where NEI hides it. */
  goodsIds: string[];
  /** Where they differ from the game. */
  differences: Difference[];
}

/** Packs a recording into the parts of a dataset, and says what they get wrong. */
export async function packRecording(
  source: string,
): Promise<{ packed: Uint8Array; report: MultiblockReport }> {
  const { format, multiblocks } = await readJson<RawIndex>(join(source, 'index.json'));
  if (format !== RECORDING_FORMAT)
    throw new Error(
      `The recording has format ${format ?? 1} instead of ${RECORDING_FORMAT}. ` +
        'Record the multiblocks again with --fresh multiblocks',
    );
  const descriptions = await readJson<RawSprite[]>(join(source, 'sprites.json'));
  const textures = joinTextures(
    await Promise.all(
      descriptions.map((sprite) => readTexture(join(source, 'sprites', sprite.file), sprite)),
    ),
  );
  const marks = await readJson<Record<'hovered' | 'selected' | 'both', number>>(
    join(source, 'marks.json'),
  );
  const names = [...descriptions.entries()].sort(([, left], [, right]) => byName(left, right));
  const ranks = new Map(names.map(([recorded], rank) => [recorded, rank]));
  const packer = new MultiblockPacker(
    (recorded) => textures.numbers[recorded]!,
    (recorded) => ranks.get(recorded)!,
  );
  const empty: Difference[] = [];
  for (const { file } of multiblocks) {
    const raw = await readJson<RawMultiblock>(join(source, file));
    if (!packer.add(raw))
      empty.push({ name: raw.name, controller: raw.controller, kind: 'empty', amounts: {} });
  }
  const { parts, reports } = packer.finish({
    sprites: textures.sprites,
    marks: {
      hovered: textures.numbers[marks.hovered]!,
      selected: textures.numbers[marks.selected]!,
      both: textures.numbers[marks.both]!,
    },
  });
  parts.set(TEXTURES_PART, textures.stills);
  parts.set(FRAMES_PART, textures.frames);
  const { kinds, slots } = parts.get(LIBRARY_PART) as MultiblockLibrary;
  const goods = [...kinds.flatMap(({ item, picked }) => [item, picked]), ...slots.flat()];
  return {
    packed: encode([...parts]),
    report: {
      multiblocks: reports.map(({ name, handler, controller, invisible }) => ({
        name,
        handler,
        controller,
        invisible,
      })),
      states: reports.reduce((total, { states }) => total + states, 0),
      goodsIds: [...new Set(goods.filter((id) => id !== null))].sort(),
      differences: [...empty, ...reports.flatMap(differencesOf)],
    },
  };
}
