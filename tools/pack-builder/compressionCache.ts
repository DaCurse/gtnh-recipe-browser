import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';

// One sequential file per version, not thousands of tiny files under Windows
// Defender. Invalid entries are misses. Reuse must preserve the exact bytes.
const hash = (input: Uint8Array) => createHash('sha256').update(input).digest('hex');
const limit = 192 * 1024 * 1024;
let active: Map<string, Buffer> | undefined;
let pending = new Map<string, Buffer>();
let size = 0;
let hits = 0;

export async function openCompressionCache(directory: string, version: string) {
  const path = join(
    directory,
    version + '-' + process.version + '-' + process.versions.zlib + '.bin',
  );
  active = new Map();
  pending = new Map();
  size = hits = 0;
  try {
    const file = await readFile(path);
    if (file.length > limit) throw new Error('oversized cache');
    for (let offset = 0; offset < file.length;) {
      const end = offset + 68 + file.readUInt32LE(offset);
      if (end > file.length) throw new Error('truncated cache');
      const bytes = file.subarray(offset + 68, end);
      if (hash(bytes) === file.toString('hex', offset + 36, offset + 68))
        active.set(file.toString('hex', offset + 4, offset + 36), bytes);
      offset = end;
    }
  } catch {
    active.clear();
  }
  return async () => {
    active = undefined; // The determinism build must compress independently.
    const parts: Buffer[] = [];
    for (const [key, bytes] of pending) {
      const header = Buffer.alloc(68);
      header.writeUInt32LE(bytes.length);
      header.write(key, 4, 'hex');
      header.write(hash(bytes), 36, 'hex');
      parts.push(header, bytes);
    }
    const result = { hits, entries: pending.size, bytes: size };
    pending.clear();
    await mkdir(directory, { recursive: true });
    const temp = path + '.' + process.pid + '.tmp';
    await writeFile(temp, Buffer.concat(parts));
    await rename(temp, path);
    return result;
  };
}

export function compressRecords(raw: Uint8Array): Buffer {
  if (!active || raw.length < 2048) return gzipSync(raw, { level: 9 });
  const key = hash(raw);
  const previous = pending.get(key);
  if (previous) return previous;
  let bytes = active.get(key);
  if (bytes) {
    try {
      if (!gunzipSync(bytes, { maxOutputLength: raw.length }).equals(raw)) bytes = undefined;
    } catch {
      bytes = undefined;
    }
  }
  if (bytes) hits++;
  else bytes = gzipSync(raw, { level: 9 });
  if (size + 68 + bytes.length <= limit) {
    size += 68 + bytes.length;
    pending.set(key, bytes);
  }
  return bytes;
}
