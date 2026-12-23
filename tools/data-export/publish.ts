#!/usr/bin/env node
/**
 * Adds a finished pack to the store, or makes a stored version public.
 *
 *   npx tsx tools/data-export/publish.ts --mode stage --pack <directory>
 *   npx tsx tools/data-export/publish.ts --mode activate --dataset <id> [--rollout-epoch <number>]
 */
import { resolve } from 'node:path';
import { buildBlockColors } from '../block-colors';
import { verifyPack } from '../pack-builder/verifier';
import { addVersion } from '../shared-store/addVersion';
import { PackDataset } from '../shared-store/packDataset';
import { removeVersions, storedVersions } from '../shared-store/storeFiles';
import { verifyVersion } from '../shared-store/verify';
import {
  readVersionsIndex,
  withActivated,
  writeVersionsIndex,
} from '../shared-store/versionsIndex';
import { argumentsMap, requiredArgument } from './lib';

const publicRoot = resolve('public');
const store = resolve(publicRoot, 'store');

async function stage(packDirectory: string) {
  await verifyPack({ packDirectory });
  const pack = await PackDataset.open(packDirectory);
  const { datasetId } = pack.manifest;
  const known = (await storedVersions(store)).some(
    ({ version }) => version.manifest.datasetId === datasetId,
  );
  const { name } = await addVersion(pack, store);
  try {
    await verifyVersion(store, pack);
  } catch (error) {
    // Nothing may build on a version that differs from its pack.
    if (!known) await removeVersions(store, ({ manifest }) => manifest.datasetId === datasetId);
    throw error;
  }
  return { datasetId, stored: name };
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
