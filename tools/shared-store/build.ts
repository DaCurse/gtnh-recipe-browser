/**
 * Builds a new shared store from the published format 7 datasets.
 *
 *   npx tsx tools/shared-store/build.ts <store> <line> [<line> ...]
 *
 * A line is a comma-separated list of versions that share goods numbers, icons
 * and data: `2.9.3,2.9.2,2.9.1`. The first is complete and the others build on
 * it, so start with the newest version. A store in `public/` also gets its version list.
 */
import { mkdir, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { addVersion } from './addVersion';
import { PublishedDataset, publishedOrder } from './published';
import { chooseStills } from './stills';
import { writeStoreIndex } from './versionsIndex';

const [store, ...lines] = process.argv.slice(2);
if (!store || !lines.length) throw new Error('Usage: build.ts <store> <version,version,...> ...');
await mkdir(store, { recursive: true });
if ((await readdir(store)).length) throw new Error(`${store} is not empty`);
const published = await readdir(join('public', 'data'));
for (const line of lines) {
  const datasets = await Promise.all(
    line.split(',').map((version) => {
      const datasetId = published.find((name) => name.startsWith(`${version}-v7-`));
      if (!datasetId) throw new Error(`No published dataset of ${version}`);
      return PublishedDataset.open('public', datasetId);
    }),
  );
  const founding = { datasets, stills: await chooseStills(datasets) };
  for (const dataset of datasets) {
    const started = Date.now();
    const order = await publishedOrder('public', dataset);
    const { version } = await addVersion(dataset, { store, order, founding });
    const size = (bytes: number) => (bytes / 1e6).toFixed(1);
    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(
      `${version.manifest.gtnhVersion}: ${size(version.files.find(({ name }) => name.startsWith(`${version.manifest.gtnhVersion}-`))!.bytes)} MB of data, ${version.sheets.length} icon sheets (${size(version.sheets.reduce((sum, sheet) => sum + sheet.bytes, 0))} MB), ${seconds} s`,
    );
  }
}
if (dirname(resolve(store)) === resolve('public')) await writeStoreIndex('public');
