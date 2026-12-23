/** Growing output buffer for the store's binary parts. */
export class ByteWriter {
  private buffer = new Uint8Array(4096);
  length = 0;

  private reserve(count: number): void {
    if (this.length + count <= this.buffer.length) return;
    const grown = new Uint8Array(Math.max(this.buffer.length * 2, this.length + count));
    grown.set(this.buffer.subarray(0, this.length));
    this.buffer = grown;
  }

  byte(value: number): void {
    this.reserve(1);
    this.buffer[this.length++] = value;
  }

  varint(value: number): void {
    let rest = value;
    while (rest >= 128) {
      this.byte((rest % 128) | 128);
      rest = Math.floor(rest / 128);
    }
    this.byte(rest);
  }

  /** Little-endian unsigned integer of `width` bytes. */
  fixed(value: number, width: number): void {
    this.reserve(width);
    let rest = value;
    for (let index = 0; index < width; index++) {
      this.buffer[this.length++] = rest % 256;
      rest = Math.floor(rest / 256);
    }
  }

  bytes(value: Uint8Array): void {
    this.reserve(value.length);
    this.buffer.set(value, this.length);
    this.length += value.length;
  }

  finish(): Uint8Array {
    return this.buffer.slice(0, this.length);
  }
}

export class ByteReader {
  offset = 0;
  constructor(readonly data: Uint8Array) {}

  varint(): number {
    let value = 0;
    let scale = 1;
    for (;;) {
      const byte = this.data[this.offset++];
      if (byte === undefined) throw new Error('Truncated number');
      value += (byte & 127) * scale;
      if (byte < 128) return value;
      scale *= 128;
    }
  }

  bytes(count: number): Uint8Array {
    if (this.offset + count > this.data.length) throw new Error('Truncated bytes');
    this.offset += count;
    return this.data.subarray(this.offset - count, this.offset);
  }

  /** `count` little-endian unsigned integers of `width` bytes. */
  integers(count: number, width: number): Uint8Array | Uint32Array | Float64Array {
    const source = this.bytes(count * width);
    if (width === 1) return source;
    if (width <= 4) {
      const result = new Uint32Array(count);
      if (width === 2)
        for (let i = 0, p = 0; i < count; i++, p += 2)
          result[i] = source[p]! | (source[p + 1]! << 8);
      else if (width === 3)
        for (let i = 0, p = 0; i < count; i++, p += 3)
          result[i] = source[p]! | (source[p + 1]! << 8) | (source[p + 2]! << 16);
      else
        for (let i = 0, p = 0; i < count; i++, p += 4)
          result[i] =
            source[p]! | (source[p + 1]! << 8) | (source[p + 2]! << 16) | (source[p + 3]! << 24);
      return result;
    }
    const result = new Float64Array(count);
    for (let i = 0; i < count; i++)
      for (let k = width - 1; k >= 0; k--) result[i] = result[i]! * 256 + source[i * width + k]!;
    return result;
  }
}
