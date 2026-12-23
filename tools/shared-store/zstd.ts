/**
 * zstd with an older version as a prefix. Small decoders have no option for a
 * prefix, so the prefix is put in front of the compressed data as stored
 * blocks. The result is an ordinary zstd frame.
 */
import { ByteReader } from './bytes';

export type Decompress = (frame: Uint8Array, size: number) => Uint8Array;

const MAGIC = 0xfd2fb528;
const STORED_BLOCK = 128 * 1024;
/** 128 MiB, more than any prefix and content together. */
const WINDOW_LOG = 27;

/** Length of a frame header without a dictionary ID and checksum. */
function headerLength(frame: Uint8Array): number {
  const input = new ByteReader(frame);
  if (input.integers(1, 4)[0] !== MAGIC) throw new Error('Not a zstd frame');
  const descriptor = input.bytes(1)[0]!;
  if (descriptor & 0b111) throw new Error('Unexpected zstd dictionary ID or checksum');
  const single = (descriptor >> 5) & 1;
  const sizeFlag = descriptor >> 6;
  return 5 + (single ? 0 : 1) + (sizeFlag ? 1 << sizeFlag : single);
}

/** An ordinary frame that decompresses to the prefix followed by the content. */
function framePrefixed(frame: Uint8Array, prefix: Uint8Array): Uint8Array {
  const start = headerLength(frame);
  const blocks = Math.ceil(prefix.length / STORED_BLOCK);
  const result = new Uint8Array(6 + blocks * 3 + prefix.length + frame.length - start);
  new DataView(result.buffer).setUint32(0, MAGIC, true);
  result[5] = (WINDOW_LOG - 10) << 3;
  let offset = 6;
  for (let position = 0; position < prefix.length; position += STORED_BLOCK) {
    const block = prefix.subarray(position, position + STORED_BLOCK);
    const header = block.length << 3;
    result[offset] = header & 255;
    result[offset + 1] = (header >> 8) & 255;
    result[offset + 2] = header >> 16;
    result.set(block, offset + 3);
    offset += 3 + block.length;
  }
  result.set(frame.subarray(start), offset);
  return result;
}

export function decompressWith(
  decompress: Decompress,
  frame: Uint8Array,
  size: number,
  prefix?: Uint8Array,
): Uint8Array {
  if (!prefix) return decompress(frame, size);
  const joined = decompress(framePrefixed(frame, prefix), prefix.length + size);
  if (joined.length !== prefix.length + size) throw new Error('Unexpected zstd content size');
  return joined.subarray(prefix.length);
}
