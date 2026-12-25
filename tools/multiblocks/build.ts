#!/usr/bin/env node
/**
 * Turns the recording of the multiblocks into the file that the pack builder
 * puts into a dataset, and says what the packed data gets wrong.
 *
 *   tsx tools/multiblocks/build.ts <recording folder> <output.mpk> <report.json>
 */
import { writeFile } from 'node:fs/promises';
import { packRecording } from './recording';

const [source, output, reportFile] = process.argv.slice(2);
if (!source || !output || !reportFile)
  throw new Error('Give a recording folder, an output file and a report file');
const { packed, report } = await packRecording(source);
await writeFile(output, packed);
await writeFile(reportFile, `${JSON.stringify(report, null, 2)}\n`);
