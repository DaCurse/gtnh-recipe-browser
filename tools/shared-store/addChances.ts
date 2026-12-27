/**
 * Adds the chances of recipes to stored versions from before the store had them.
 *
 *   npx tsx tools/shared-store/addChances.ts public
 *
 * They come from the recipes in the store, so no export is needed. A version keeps its ID and all
 * its other parts, and nothing that was downloaded before is downloaded again.
 */
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { encodeColumns } from '../../src/lib/dataset/store/columns';
import { CHANCES_PART, type StoreVersion } from '../../src/lib/dataset/store/storeFormat';
import { zstd } from './addVersion';
import { chancesPart } from './partValues';
import { openStore, placeFile, sha256, storedVersions } from './storeFiles';
import { readVersionsIndex, sizes, writeVersionsIndex } from './versionsIndex';

const publicRoot = process.argv[2];
if (!publicRoot) throw new Error('Name the public folder');
const store = join(publicRoot, 'store');
const workFolder = join(tmpdir(), `chances-${process.pid}`);
const index = await readVersionsIndex(publicRoot);

for (const { name, version } of await storedVersions(store)) {
  const { datasetId, gtnhVersion, recipeShards } = version.manifest;
  const entry = index.versions.find((published) => published.datasetId === datasetId);
  const { reader, close } = openStore(store, version);
  try {
    if (!entry || reader.has(CHANCES_PART)) continue;
    const value = await chancesPart(recipeShards, ({ logicalId }) => reader.part(logicalId));
    const ids = await reader.goods();
    const raw = encodeColumns([value], {
      ids,
      numbers: new Map(ids.map((id, number) => [id, number])),
    });
    const bytes = await zstd(raw);
    const file = `${gtnhVersion}-${sha256(bytes).slice(0, 12)}.data`;
    await placeFile(join(store, file), bytes, workFolder);
    const next: StoreVersion = {
      ...version,
      files: [...version.files, { name: file, bytes: bytes.length }],
      parts: [
        ...version.parts,
        {
          key: CHANCES_PART,
          file: version.files.length,
          offset: 0,
          length: bytes.length,
          size: raw.length,
          sha256: sha256(bytes),
        },
      ],
    };
    const written = openStore(store, next);
    const same = isDeepStrictEqual(await written.reader.part(CHANCES_PART), value);
    await written.close();
    if (!same) throw new Error(`The chances of ${gtnhVersion} can't be read back`);
    const description = JSON.stringify(next);
    const nextName = `${datasetId}.${sha256(Buffer.from(description)).slice(0, 12)}.json`;
    await placeFile(join(store, nextName), description, workFolder);
    Object.assign(entry, { packManifestUrl: `./store/${nextName}`, ...sizes(next) });
    await writeVersionsIndex(publicRoot, index);
    await rm(join(store, name));
    console.log(`${gtnhVersion}: ${(bytes.length / 1e3).toFixed(0)} KB`);
  } finally {
    await close();
  }
}
await rm(workFolder, { recursive: true, force: true });
