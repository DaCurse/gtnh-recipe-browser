#!/usr/bin/env node
import { buildPack, type BuildPackOptions } from './builder';

function usage(): never {
  console.error(`Usage:
  npm run pack -- --data <data.bin> --atlas <atlas.webp> --gtnh-version <version> \\
    --output <directory> [--dataset-id <id>] \\
    [--display-name <name>] [--base-url <url>] \\
    [--special-data <browser-nei-special.json>] [--machine-crafters <machine-crafters.json>] \\
    [--multiblocks <multiblocks.mpk>] [--quest-mobs <quest-mobs.mpk>] \\
    --layout <shared-layout.json>

The output directory must not already exist. Inputs must be ShadowTheAge format-v5 assets.`);
  process.exit(2);
}

function parseArguments(args: string[]): BuildPackOptions {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1];
    if (!key?.startsWith('--') || value === undefined || value.startsWith('--')) usage();
    values.set(key.slice(2), value);
  }
  const required = (key: string) => values.get(key) ?? usage();
  const supported = new Set([
    'data',
    'atlas',
    'gtnh-version',
    'output',
    'dataset-id',
    'display-name',
    'base-url',
    'special-data',
    'machine-crafters',
    'multiblocks',
    'quest-mobs',
    'layout',
    'format-version',
  ]);
  for (const key of values.keys()) {
    if (!supported.has(key)) throw new Error(`Unknown option --${key}`);
  }
  if (values.has('format-version'))
    throw new Error('The pack builder emits format 7 only; --format-version is obsolete');
  if (!values.has('layout')) throw new Error('--layout is required');
  return {
    dataPath: required('data'),
    atlasPath: required('atlas'),
    gtnhVersion: required('gtnh-version'),
    outputDirectory: required('output'),
    datasetId: values.get('dataset-id'),
    displayName: values.get('display-name'),
    baseUrl: values.get('base-url'),
    specialDataPath: values.get('special-data'),
    machineCraftersPath: values.get('machine-crafters'),
    multiblocksPath: values.get('multiblocks'),
    questMobsPath: values.get('quest-mobs'),
    layoutPath: values.get('layout'),
  };
}

try {
  const result = await buildPack(parseArguments(process.argv.slice(2)));
  console.log(
    JSON.stringify(
      {
        manifest: result.manifestPath,
        datasetId: result.manifest.datasetId,
        assets: result.manifest.totals.assets,
        offlineBytes: result.manifest.totals.offlineBytes,
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exitCode = 1;
}
