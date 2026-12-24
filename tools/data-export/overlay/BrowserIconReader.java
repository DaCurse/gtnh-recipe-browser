package com.github.dcysteine.nesql.exporter.render;

import java.nio.ByteBuffer;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.Queue;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL12;
import org.lwjgl.opengl.GL15;
import org.lwjgl.opengl.GL21;

/**
 * Reads drawn icons back in batches. Reading one at once makes the game wait
 * until the graphics card has drawn it, which took longer than all the drawing.
 */
final class BrowserIconReader {

  /** Icons that may wait on the graphics card. */
  private static final int WAITING = 256;

  private static final class Request {

    final Path path;
    final int size;
    final boolean flipped;
    final int buffer;

    Request(Path path, int size, boolean flipped, int buffer) {
      this.path = path;
      this.size = size;
      this.flipped = flipped;
      this.buffer = buffer;
    }
  }

  private final BrowserIconWriter writer;
  private final Queue<Request> requests = new ArrayDeque<>();

  BrowserIconReader(BrowserIconWriter writer) {
    this.writer = writer;
  }

  /** Asks for the bound framebuffer. OpenGL counts rows from the bottom, which `flipped` undoes. */
  void read(Path path, int size, boolean flipped) {
    if (requests.size() == WAITING) store(requests.remove());
    int buffer = GL15.glGenBuffers();
    GL15.glBindBuffer(GL21.GL_PIXEL_PACK_BUFFER, buffer);
    GL15.glBufferData(GL21.GL_PIXEL_PACK_BUFFER, 4L * size * size, GL15.GL_STREAM_READ);
    GL11.glReadPixels(0, 0, size, size, GL12.GL_BGRA, GL11.GL_UNSIGNED_BYTE, 0L);
    GL15.glBindBuffer(GL21.GL_PIXEL_PACK_BUFFER, 0);
    requests.add(new Request(path, size, flipped, buffer));
  }

  /** Hands over everything asked for so far. */
  void finish() {
    while (!requests.isEmpty()) store(requests.remove());
  }

  private void store(Request request) {
    int size = request.size;
    ByteBuffer bytes = BufferUtils.createByteBuffer(4 * size * size);
    GL15.glBindBuffer(GL21.GL_PIXEL_PACK_BUFFER, request.buffer);
    GL15.glGetBufferSubData(GL21.GL_PIXEL_PACK_BUFFER, 0L, bytes);
    GL15.glBindBuffer(GL21.GL_PIXEL_PACK_BUFFER, 0);
    GL15.glDeleteBuffers(request.buffer);
    writer.write(request.path, bytes.asIntBuffer(), size, request.flipped);
  }
}
