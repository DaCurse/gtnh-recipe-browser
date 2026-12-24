package com.github.dcysteine.nesql.exporter.render;

import java.io.IOException;
import java.nio.IntBuffer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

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

  /** The game, the exporter and the writer need threads too. */
  private static final int ENCODERS = Math.max(
    2,
    Math.min(4, Runtime.getRuntime().availableProcessors() - 4)
  );

  private static final ThreadLocal<PngWriter> ENCODER = ThreadLocal.withInitial(PngWriter::new);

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
  private final ExecutorService encoders = Executors.newFixedThreadPool(ENCODERS, task -> {
    Thread thread = new Thread(task, "NESQL icon encoder");
    thread.setDaemon(true);
    return thread;
  });
  private final Thread writer = new Thread(this::store, "NESQL icon writer");
  private volatile Throwable failure;
  private int count;

  BrowserIconWriter() {
    writer.setDaemon(true);
    writer.start();
  }

  void write(Path path, IntBuffer pixels, int size, boolean flipped) {
    rethrow();
    permits.acquireUninterruptibly();
    count++;
    pending.add(new Entry(path, encoders.submit(() -> ENCODER.get().write(pixels, size, flipped))));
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
