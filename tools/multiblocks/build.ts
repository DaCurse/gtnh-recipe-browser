#!/usr/bin/env node
/**
 * Turns the recording of the multiblocks into the file that the pack builder
 * puts into a dataset, and says what the packed data gets wrong.
 *
 *   tsx tools/multiblocks/build.ts <recording folder> <output.mpk> <report.json>
 */
import { encode } from '@msgpack/msgpack';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  FRAMES_PART,
  LIBRARY_PART,
  TEXTURES_PART,
  type MultiblockLibrary,
} from '../../src/lib/multiblocks/format';
import { MultiblockPacker, type PackReport } from './pack';
import type { RawMultiblock, RawSprite } from './raw';
import { joinTextures, readTexture } from './textures';

const readJson = async <T>(path: string): Promise<T> =>
  JSON.parse(await readFile(path, 'utf8')) as T;

export interface MultiblockReport {
  multiblocks: Array<{ name: string; handler: string; controller: string }>;
  /** Settings of all sliders together that were recorded. */
  states: number;
  /** Every item they show, which the dataset has to keep even where NEI hides it. */
  goodsIds: string[];
  /** The multiblocks that differ from the game somewhere. */
  problems: Array<{ subject: string; error: string }>;
}

/** What someone has to look at. Each one needs a fix or a documented reason. */
function problemsOf({
  name,
  states,
  mismatches,
  ...report
}: PackReport): MultiblockReport['problems'] {
  const wrong = Math.max(0, ...mismatches.map((mismatch) => mismatch.blocks));
  return [
    ...(mismatches.length
      ? [`up to ${wrong} blocks differ in ${mismatches.length} of ${states} settings`]
      : []),
    ...(report.candidateDifferences
      ? [`what fits differs in ${report.candidateDifferences} of ${states} settings`]
      : []),
    ...(report.invisible.length ? [`not drawn: ${report.invisible.join(', ')}`] : []),
  ].map((error) => ({ subject: name, error }));
}

async function packMultiblocks(
  source: string,
  output: string,
): Promise<{ reports: PackReport[]; empty: string[]; goodsIds: string[] }> {
  const list = await readJson<Array<{ file: string }>>(join(source, 'index.json'));
  const descriptions = await readJson<RawSprite[]>(join(source, 'sprites.json'));
  const textures = joinTextures(
    await Promise.all(
      descriptions.map((sprite) => readTexture(join(source, 'sprites', sprite.file), sprite)),
    ),
  );
  const marks = await readJson<Record<'hovered' | 'selected' | 'both', number>>(
    join(source, 'marks.json'),
  );
  const packer = new MultiblockPacker((recorded) => textures.numbers[recorded]!);
  const empty: string[] = [];
  for (const { file } of list) {
    const raw = await readJson<RawMultiblock>(join(source, file));
    if (!packer.add(raw)) empty.push(raw.name);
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
  await writeFile(output, encode([...parts]));
  const { kinds, slots } = parts.get(LIBRARY_PART) as MultiblockLibrary;
  const goods = [...kinds.flatMap(({ item, picked }) => [item, picked]), ...slots.flat()];
  return {
    reports,
    empty,
    goodsIds: [...new Set(goods.filter((id) => id !== null))].sort(),
  };
}

const [source, output, reportFile] = process.argv.slice(2);
if (!source || !output || !reportFile)
  throw new Error('Give a recording folder, an output file and a report file');
const { reports, empty, goodsIds } = await packMultiblocks(source, output);
const report: MultiblockReport = {
  multiblocks: reports.map(({ name, handler, controller }) => ({ name, handler, controller })),
  states: reports.reduce((total, { states }) => total + states, 0),
  goodsIds,
  problems: [
    ...empty.map((name) => ({ subject: name, error: 'the game shows it without blocks' })),
    ...reports.flatMap(problemsOf),
  ],
};
await writeFile(reportFile, `${JSON.stringify(report, null, 2)}\n`);
