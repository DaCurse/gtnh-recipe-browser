/** Opens a store on disk in Node. */
import { createHash } from 'node:crypto';
import { open, readFile, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import type { StoreVersion } from './storeFormat';
import { StoreReader } from './storeReader';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export async function openStore(directory: string, version: string) {
  const files = new Map<string, Promise<FileHandle>>();
  const description = JSON.parse(
    await readFile(join(directory, `${version}.json`), 'utf8'),
  ) as StoreVersion;
  const reader = new StoreReader(description, {
    async range(name, offset, length) {
      if (!files.has(name)) files.set(name, open(join(directory, name)));
      const bytes = new Uint8Array(length);
      const { bytesRead } = await (await files.get(name)!).read(bytes, 0, length, offset);
      if (bytesRead !== length) throw new Error(`${name} is too short`);
      return bytes;
    },
    decompress: (frame) => new Uint8Array(zstdDecompressSync(frame)),
    sha256,
  });
  const close = async () => {
    for (const file of files.values()) await (await file).close();
  };
  return { reader, close };
}
