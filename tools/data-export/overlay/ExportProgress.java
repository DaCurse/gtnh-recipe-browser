package com.github.dcysteine.nesql.exporter.main;

import java.io.File;
import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.lang.management.ThreadInfo;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.LongAdder;

/**
 * Proof of life for an unattended export.
 *
 * <p>Every unit of real work calls {@link #tick()}. A daemon thread publishes a
 * heartbeat file and ends the process when the work stops: a wedged native
 * lookup cannot be interrupted, so waiting for it would leave a client running
 * until a person notices. Before halting it writes the stack of every thread,
 * which names the handler or renderer that hung.
 */
public final class ExportProgress {

  /** The launcher maps these exit codes to a readable failure. */
  static final int EXIT_STALLED = 71;
  static final int EXIT_FAILED = 72;
  static final int EXIT_ORPHANED = 73;

  private static final long DEFAULT_STALL_SECONDS = 240;
  /** Mod loading reports nothing until the main menu starts ticking. */
  private static final long BOOT_SECONDS = 900;
  private static final LongAdder WORK = new LongAdder();
  private static final List<String> STEPS = new ArrayList<>();
  private static final List<String> PROBLEMS = new ArrayList<>();
  private static volatile String step = "boot";
  private static volatile long stepStarted = System.nanoTime();
  private static volatile boolean finished;

  private ExportProgress() {}

  /** Names the work in progress; the previous step's duration is kept. */
  public static synchronized void step(String name) {
    long now = System.nanoTime();
    STEPS.add(
      "{\"step\":" + quote(step) + ",\"milliseconds\":" + (now - stepStarted) / 1_000_000 + "}"
    );
    step = name;
    stepStarted = now;
    WORK.increment();
    System.out.println("[ExportProgress] " + name);
  }

  public static void tick() {
    WORK.increment();
  }

  /**
   * Records something that made the data incomplete without ending the run, so
   * one export reports every problem at once instead of the first.
   */
  public static synchronized void problem(String subject, Throwable error) {
    StringBuilder text = new StringBuilder(String.valueOf(error));
    for (Throwable cause = error.getCause(); cause != null; cause = cause.getCause()) text
      .append("; caused by ")
      .append(cause);
    if (error.getStackTrace().length > 0) text.append(" at ").append(error.getStackTrace()[0]);
    PROBLEMS.add("{\"subject\":" + quote(subject) + ",\"error\":" + quote(text.toString()) + "}");
    System.err.println("[ExportProgress] problem in " + subject + ": " + text);
    error.printStackTrace();
  }

  static synchronized String report() {
    return (
      "\"steps\": [" +
      String.join(",", STEPS) +
      "],\n  \"problems\": [" +
      String.join(",", PROBLEMS) +
      "]"
    );
  }

  /** Writes what a finished part of the run reported to a file of its own. */
  static synchronized void split(File target) throws IOException {
    step("next");
    Files.write(target.toPath(), ("{" + report() + "}\n").getBytes(StandardCharsets.UTF_8));
    STEPS.clear();
    PROBLEMS.clear();
  }

  static void finish() {
    finished = true;
  }

  static void watch(File status) {
    long workLimit = Long.getLong("nesql.automation.stallSeconds", DEFAULT_STALL_SECONDS);
    long parent = Long.getLong("nesql.automation.parent", 0L);
    File heartbeat = new File(status.getParentFile(), "heartbeat.json");
    File threads = new File(status.getParentFile(), "stalled-threads.txt");
    Thread watchdog = new Thread(() -> {
      long seen = -1;
      long changed = System.nanoTime();
      while (true) {
        long work = WORK.sum();
        long now = System.nanoTime();
        if (work != seen) {
          seen = work;
          changed = now;
        }
        long idle = (now - changed) / 1_000_000_000L;
        long limit = "boot".equals(step) ? Math.max(BOOT_SECONDS, workLimit) : workLimit;
        if (parent != 0 && !alive(parent)) Runtime.getRuntime().halt(EXIT_ORPHANED);
        Runtime runtime = Runtime.getRuntime();
        write(
          heartbeat,
          "{\"step\":" +
            quote(step) +
            ",\"work\":" +
            work +
            ",\"idleSeconds\":" +
            idle +
            ",\"heapMegabytes\":" +
            ((runtime.totalMemory() - runtime.freeMemory()) >> 20) +
            "}\n"
        );
        if (idle > (finished ? 30 : limit)) {
          // Complete outputs are already on disk when only the exit hangs.
          if (finished) Runtime.getRuntime().halt(0);
          write(threads, dump());
          System.err.println("[ExportProgress] no progress for " + idle + "s in " + step);
          Runtime.getRuntime().halt(EXIT_STALLED);
        }
        try {
          Thread.sleep(2_000L);
        } catch (InterruptedException ignored) {
          return;
        }
      }
    }, "NESQL export watchdog");
    watchdog.setDaemon(true);
    watchdog.setPriority(Thread.MAX_PRIORITY);
    watchdog.start();
  }

  /** ProcessHandle is Java 9+, while the exporter mod is compiled for Java 8. */
  private static boolean alive(long process) {
    try {
      Class<?> type = Class.forName("java.lang.ProcessHandle");
      Object handle = type.getMethod("of", long.class).invoke(null, process);
      if (!((java.util.Optional<?>) handle).isPresent()) return false;
      return (Boolean) type.getMethod("isAlive").invoke(((java.util.Optional<?>) handle).get());
    } catch (ReflectiveOperationException unsupported) {
      return true;
    }
  }

  private static String dump() {
    StringBuilder out = new StringBuilder("Stalled step: ").append(step).append("\n\n");
    for (ThreadInfo info : ManagementFactory.getThreadMXBean().dumpAllThreads(true, true)) {
      out.append('"').append(info.getThreadName()).append("\" ").append(info.getThreadState());
      if (info.getLockName() != null) out.append(" on ").append(info.getLockName());
      out.append('\n');
      for (StackTraceElement element : info.getStackTrace())
        out.append("  at ").append(element).append('\n');
      out.append('\n');
    }
    return out.toString();
  }

  private static void write(File target, String text) {
    try {
      File temporary = new File(target.getPath() + ".tmp");
      Files.write(temporary.toPath(), text.getBytes(StandardCharsets.UTF_8));
      Files.move(temporary.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING);
    } catch (IOException ignored) {
      // A reader may hold the file for a moment on Windows; the next beat replaces it.
    }
  }

  static String quote(String value) {
    StringBuilder out = new StringBuilder("\"");
    for (char character : value.toCharArray()) {
      if (character == '"' || character == '\\') out.append('\\').append(character);
      else if (character < 0x20) out.append(String.format("\\u%04x", (int) character));
      else out.append(character);
    }
    return out.append('"').toString();
  }
}
