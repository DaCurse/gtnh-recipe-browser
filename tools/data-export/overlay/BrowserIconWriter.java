package com.github.dcysteine.nesql.exporter.render;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import javax.imageio.ImageIO;

/**
 * Compresses rendered icons away from the client thread.
 *
 * <p>Only drawing and reading pixels back need the GL context. PNG encoding
 * runs on a small pool, and one writer stores the results in render order so
 * the archive's entry order does not depend on thread timing.
 */
final class BrowserIconWriter {

  /** Bounds memory while encoding falls behind rendering. */
  private static final int MAX_PENDING = 1024;

  private static final class Entry {

    final Path path;
    final Future<byte[]> png;

    Entry(Path path, Future<byte[]> png) {
      this.path = path;
      this.png = png;
    }
  }

  private static final Entry END = new Entry(null, null);

  private final LinkedBlockingQueue<Entry> pending = new LinkedBlockingQueue<>();
  private final Semaphore permits = new Semaphore(MAX_PENDING);
  private final ExecutorService encoders = Executors.newFixedThreadPool(3, task -> {
    Thread thread = new Thread(task, "NESQL icon encoder");
    thread.setDaemon(true);
    return thread;
  });
  private final Thread writer = new Thread(this::store, "NESQL icon writer");
  private volatile Throwable failure;
  private int count;

  BrowserIconWriter() {
    // The default stream cache creates a temporary file for every icon.
    ImageIO.setUseCache(false);
    writer.setDaemon(true);
    writer.start();
  }

  void write(Path path, BufferedImage image) {
    rethrow();
    permits.acquireUninterruptibly();
    count++;
    pending.add(
      new Entry(
        path,
        encoders.submit(() -> {
          ByteArrayOutputStream bytes = new ByteArrayOutputStream(4096);
          if (!ImageIO.write(image, "PNG", bytes)) throw new IOException("No PNG encoder");
          return bytes.toByteArray();
        })
      )
    );
  }

  private void store() {
    try {
      for (Entry entry = pending.take(); entry != END; entry = pending.take()) {
        try {
          if (failure == null) {
            Files.createDirectories(entry.path.getParent());
            Files.write(entry.path, entry.png.get());
          }
        } catch (Throwable error) {
          failure = new IOException("Cannot store icon " + entry.path, error);
        } finally {
          permits.release();
        }
      }
    } catch (InterruptedException stopped) {
      failure = stopped;
    }
  }

  /** Waits until every icon is in the archive, and reports the first failure. */
  int finish() {
    pending.add(END);
    encoders.shutdown();
    try {
      writer.join(TimeUnit.MINUTES.toMillis(5));
    } catch (InterruptedException stopped) {
      Thread.currentThread().interrupt();
    }
    if (writer.isAlive()) throw new IllegalStateException("Icon archive writer did not finish");
    rethrow();
    return count;
  }

  private void rethrow() {
    if (failure != null) throw new IllegalStateException("Icon export failed", failure);
  }
}
