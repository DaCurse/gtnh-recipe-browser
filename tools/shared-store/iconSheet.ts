/**
 * A picture of a decoded icon pack, eight icons wide. PNG is lossless in every
 * browser and needs no compression here, because it only lives in memory.
 */
const COLUMNS = 8;
const LARGEST_BLOCK = 65535;

const CRC_TABLES = (() => {
  const tables = Array.from({ length: 8 }, () => new Uint32Array(256));
  for (let byte = 0; byte < 256; byte++) {
    let value = byte;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    tables[0]![byte] = value;
  }
  for (let byte = 0; byte < 256; byte++)
    for (let table = 1; table < 8; table++) {
      const previous = tables[table - 1]![byte]!;
      tables[table]![byte] = (previous >>> 8) ^ tables[0]![previous & 255]!;
    }
  return tables as [
    Uint32Array,
    Uint32Array,
    Uint32Array,
    Uint32Array,
    Uint32Array,
    Uint32Array,
    Uint32Array,
    Uint32Array,
  ];
})();

function crc32(bytes: Uint8Array): number {
  const [t0, t1, t2, t3, t4, t5, t6, t7] = CRC_TABLES;
  let crc = -1;
  let index = 0;
  for (; index + 8 <= bytes.length; index += 8) {
    crc ^=
      bytes[index]! |
      (bytes[index + 1]! << 8) |
      (bytes[index + 2]! << 16) |
      (bytes[index + 3]! << 24);
    crc =
      t7[crc & 255]! ^
      t6[(crc >>> 8) & 255]! ^
      t5[(crc >>> 16) & 255]! ^
      t4[crc >>> 24]! ^
      t3[bytes[index + 4]!]! ^
      t2[bytes[index + 5]!]! ^
      t1[bytes[index + 6]!]! ^
      t0[bytes[index + 7]!]!;
  }
  for (; index < bytes.length; index++) crc = (crc >>> 8) ^ t0[(crc ^ bytes[index]!) & 255]!;
  return ~crc >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(data.length + 12);
  const view = new DataView(result.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index++) result[4 + index] = type.charCodeAt(index);
  result.set(data, 8);
  view.setUint32(data.length + 8, crc32(result.subarray(4, data.length + 8)));
  return result;
}

/** A zlib stream of stored blocks. */
function stored(data: Uint8Array): Uint8Array {
  const blocks = Math.ceil(data.length / LARGEST_BLOCK);
  const result = new Uint8Array(2 + blocks * 5 + data.length + 4);
  result.set([0x78, 0x01]);
  let offset = 2;
  for (let start = 0; start < data.length; start += LARGEST_BLOCK) {
    const block = data.subarray(start, start + LARGEST_BLOCK);
    const last = start + LARGEST_BLOCK >= data.length ? 1 : 0;
    const { length } = block;
    result.set([last, length & 255, length >> 8, ~length & 255, (~length >> 8) & 255], offset);
    result.set(block, offset + 5);
    offset += 5 + length;
  }
  let low = 1;
  let high = 0;
  for (let index = 0; index < data.length;) {
    for (const end = Math.min(index + 5552, data.length); index < end; index++) {
      low += data[index]!;
      high += low;
    }
    low %= 65521;
    high %= 65521;
  }
  new DataView(result.buffer).setUint32(offset, high * 65536 + low);
  return result;
}

export function iconSheetPng(icons: readonly Uint32Array[], size: number): Blob {
  const rows = Math.ceil(icons.length / COLUMNS);
  const stride = COLUMNS * size * 4 + 1;
  const pixels = new Uint8Array(rows * size * stride);
  icons.forEach((icon, index) => {
    const bytes = new Uint8Array(icon.buffer, icon.byteOffset, icon.byteLength);
    const left = 1 + (index % COLUMNS) * size * 4;
    const top = Math.floor(index / COLUMNS) * size;
    for (let row = 0; row < size; row++)
      pixels.set(bytes.subarray(row * size * 4, (row + 1) * size * 4), (top + row) * stride + left);
  });
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, COLUMNS * size);
  view.setUint32(4, rows * size);
  header.set([8, 6], 8);
  return new Blob(
    [
      Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
      chunk('IHDR', header),
      chunk('IDAT', stored(pixels)),
      chunk('IEND', new Uint8Array(0)),
    ],
    { type: 'image/png' },
  );
}
