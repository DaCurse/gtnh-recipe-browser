import { decode } from '@msgpack/msgpack';
import { decompress } from '../dataset/datasetAssets';
import { getCachedAsset, getCachedMetadata } from '../dataset/storage';

function addHashes(value: unknown, hashes: Set<string>): void {
  if (value === null || typeof value !== 'object') return;
  if ('sha256' in value && typeof value.sha256 === 'string') hashes.add(value.sha256);
  for (const child of Object.values(value)) addHashes(child, hashes);
}

/**
 * The questbook and quest links of every version, by hash, from the lists saved on this device.
 * Without them, no quest files were stored.
 */
export async function savedQuestFiles(): Promise<string[]> {
  const hashes = new Set<string>();
  for (const key of ['questbook-versions', 'quest-links-versions'])
    addHashes((await getCachedMetadata(key))?.value, hashes);
  return [...hashes];
}

/** Adds the files that the stored ones lead to, such as icon sheets and parts of the links. */
export async function withLinkedQuestFiles(files: readonly string[]): Promise<Set<string>> {
  const hashes = new Set(files);
  for (const file of files) {
    const stored = await getCachedAsset(file);
    if (stored) addHashes(decode(await decompress(stored)), hashes);
  }
  return hashes;
}
