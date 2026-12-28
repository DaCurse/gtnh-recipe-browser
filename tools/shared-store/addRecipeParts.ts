/**
 * Adds what Recipe Chain reads of the recipes to stored versions from before the store had it: the
 * chances of outputs, the recipes that multiply an ingredient, those that recycle, and voltages.
 *
 *   npx tsx tools/shared-store/addRecipeParts.ts public
 *
 * They come from the recipes in the store, so no export is needed. A version keeps its ID and all
 * its other parts, and nothing that was downloaded before is downloaded again.
 */
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { encodeColumns } from '../../src/lib/dataset/store/columns';
import {
  CHANCES_PART,
  GAINS_PART,
  RECYCLING_PART,
  VOLTAGES_PART,
  type ChainsPart,
  type StoreVersion,
} from '../../src/lib/dataset/store/storeFormat';
import { zstd } from './addVersion';
import { gainsPart } from './gains';
import { chancesPart, recyclingPart, voltagesPart } from './partValues';
import { openStore, placeFile, sha256, storedVersions } from './storeFiles';
import { readVersionsIndex, sizes, writeVersionsIndex } from './versionsIndex';

const publicRoot = process.argv[2];
if (!publicRoot) throw new Error('Name the public folder');
const store = join(publicRoot, 'store');
const workFolder = join(tmpdir(), `recipe-parts-${process.pid}`);
const index = await readVersionsIndex(publicRoot);
type Read = (asset: { logicalId: string }) => Promise<unknown>;
type Assets = StoreVersion['manifest']['recipeShards'];
const PARTS: Record<string, (assets: Assets, read: Read) => Promise<unknown>> = {
  [CHANCES_PART]: chancesPart,
  [GAINS_PART]: async (assets, read) =>
    gainsPart(assets, read, (await read({ logicalId: 'chains' })) as ChainsPart),
  [RECYCLING_PART]: recyclingPart,
  [VOLTAGES_PART]: voltagesPart,
};

for (const { name, version } of await storedVersions(store)) {
  const { datasetId, gtnhVersion, recipeShards } = version.manifest;
  const entry = index.versions.find((published) => published.datasetId === datasetId);
  const { reader, close } = openStore(store, version);
  try {
    const missing = Object.keys(PARTS).filter((key) => !reader.has(key));
    if (!entry || !missing.length) continue;
    const read: Read = ({ logicalId }) => reader.part(logicalId);
    const ids = await reader.goods();
    const table = { ids, numbers: new Map(ids.map((id, number) => [id, number])) };
    const next: StoreVersion = { ...version, files: [...version.files], parts: [...version.parts] };
    const values = new Map<string, unknown>();
    for (const key of missing) {
      const value = await PARTS[key]!(recipeShards, read);
      values.set(key, value);
      const raw = encodeColumns([value], table);
      const bytes = await zstd(raw);
      const file = `${gtnhVersion}-${sha256(bytes).slice(0, 12)}.data`;
      await placeFile(join(store, file), bytes, workFolder);
      next.parts.push({
        key,
        file: next.files.push({ name: file, bytes: bytes.length }) - 1,
        offset: 0,
        length: bytes.length,
        size: raw.length,
        sha256: sha256(bytes),
      });
      console.log(`${gtnhVersion}: ${key}, ${(bytes.length / 1e3).toFixed(0)} KB`);
    }
    const written = openStore(store, next);
    for (const [key, value] of values)
      if (!isDeepStrictEqual(await written.reader.part(key), value))
        throw new Error(`The ${key} of ${gtnhVersion} can't be read back`);
    await written.close();
    const description = JSON.stringify(next);
    const nextName = `${datasetId}.${sha256(Buffer.from(description)).slice(0, 12)}.json`;
    await placeFile(join(store, nextName), description, workFolder);
    Object.assign(entry, { packManifestUrl: `./store/${nextName}`, ...sizes(next) });
    await writeVersionsIndex(publicRoot, index);
    await rm(join(store, name));
  } finally {
    await close();
  }
}
await rm(workFolder, { recursive: true, force: true });
