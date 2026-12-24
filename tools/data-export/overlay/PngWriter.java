package com.github.dcysteine.nesql.exporter.render;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.IntBuffer;
import java.nio.charset.StandardCharsets;
import java.util.zip.CRC32;
import java.util.zip.Deflater;

/**
 * Writes small square pictures as PNG files. Java's own writer sets up a new
 * compressor for each, which takes longer than compressing an icon.
 */
final class PngWriter {

  private static final byte[] SIGNATURE = { (byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n' };
  private static final int RGBA = 6;

  private final Deflater deflater = new Deflater(Deflater.BEST_SPEED);
  private final byte[] block = new byte[16384];

  /** The pixels are ARGB numbers, row by row, and `flipped` starts with the last row. */
  byte[] write(IntBuffer pixels, int size, boolean flipped) throws IOException {
    byte[] rows = new byte[size * (1 + 4 * size)];
    int to = 0;
    for (int row = 0; row < size; row++) {
      int from = (flipped ? size - 1 - row : row) * size;
      rows[to++] = 0; // No filter.
      for (int column = 0; column < size; column++) {
        int pixel = pixels.get(from + column);
        rows[to++] = (byte) (pixel >> 16);
        rows[to++] = (byte) (pixel >> 8);
        rows[to++] = (byte) pixel;
        rows[to++] = (byte) (pixel >>> 24);
      }
    }
    ByteArrayOutputStream data = new ByteArrayOutputStream(4096);
    deflater.reset();
    deflater.setInput(rows);
    deflater.finish();
    while (!deflater.finished()) data.write(block, 0, deflater.deflate(block));

    ByteArrayOutputStream header = new ByteArrayOutputStream();
    DataOutputStream fields = new DataOutputStream(header);
    fields.writeInt(size);
    fields.writeInt(size);
    fields.write(new byte[] { 8, RGBA, 0, 0, 0 });

    ByteArrayOutputStream file = new ByteArrayOutputStream(data.size() + 64);
    DataOutputStream out = new DataOutputStream(file);
    out.write(SIGNATURE);
    chunk(out, "IHDR", header.toByteArray());
    chunk(out, "IDAT", data.toByteArray());
    chunk(out, "IEND", new byte[0]);
    return file.toByteArray();
  }

  private static void chunk(DataOutputStream out, String name, byte[] data) throws IOException {
    byte[] type = name.getBytes(StandardCharsets.US_ASCII);
    CRC32 check = new CRC32();
    check.update(type);
    check.update(data);
    out.writeInt(data.length);
    out.write(type);
    out.write(data);
    out.writeInt((int) check.getValue());
  }
}
