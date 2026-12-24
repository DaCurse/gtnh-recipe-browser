#!/usr/bin/env node
/**
 * Adds a finished pack to the store, or makes a stored version public.
 *
 *   npx tsx tools/data-export/publish.ts --mode stage --pack <directory>
 *   npx tsx tools/data-export/publish.ts --mode activate --dataset <id> [--rollout-epoch <number>]
 */
import { resolve } from 'node:path';
import { buildBlockColors } from '../block-colors';
import { addPack } from '../shared-store/buildStore';
import { removeVersions, storedVersions } from '../shared-store/storeFiles';
import {
  readVersionsIndex,
  withActivated,
  writeVersionsIndex,
} from '../shared-store/versionsIndex';
import { argumentsMap, requiredArgument } from './lib';

const publicRoot = resolve('public');
const store = resolve(publicRoot, 'store');

async function stage(packDirectory: string) {
  const { name, version } = await addPack(store, packDirectory);
  return { datasetId: version.manifest.datasetId, stored: name };
}

async function activate(datasetId: string, rolloutEpoch?: number) {
  const stored = (await storedVersions(store)).find(
    ({ version }) => version.manifest.datasetId === datasetId,
  );
  if (!stored) throw new Error(`The store has no ${datasetId}`);
  const index = await readVersionsIndex(publicRoot);
  const next = withActivated(index, stored, rolloutEpoch);
  await writeVersionsIndex(publicRoot, next);
  // The replaced dataset goes only after the new list is in place.
  const removed = index.versions
    .map((entry) => entry.datasetId)
    .filter((id) => !next.versions.some((entry) => entry.datasetId === id));
  await removeVersions(store, ({ manifest }) => removed.includes(manifest.datasetId));
  await buildBlockColors();
  return { datasetId, versions: next.versions.map((entry) => entry.datasetId), removed };
}

const args = argumentsMap(process.argv.slice(2));
const mode = requiredArgument(args, 'mode');
const epoch = args.get('rollout-epoch');
if (epoch !== undefined && (mode !== 'activate' || !Number.isSafeInteger(Number(epoch))))
  throw new Error('--rollout-epoch needs --mode activate and a whole number');
if (mode !== 'stage' && mode !== 'activate')
  throw new Error(`Unknown mode ${mode}; expected stage or activate`);
console.log(
  JSON.stringify(
    mode === 'stage'
      ? await stage(resolve(requiredArgument(args, 'pack')))
      : await activate(
          requiredArgument(args, 'dataset'),
          epoch === undefined ? undefined : Number(epoch),
        ),
    null,
    2,
  ),
);
