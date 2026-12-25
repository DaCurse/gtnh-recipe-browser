package com.github.dcysteine.nesql.still;

import java.lang.invoke.MethodHandle;
import java.lang.invoke.MethodHandles;
import java.lang.reflect.Field;
import java.util.Collections;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.ConcurrentSkipListSet;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.locks.ReentrantLock;

/**
 * The clock and the dice of the game. For the thread that called {@link #stop} time stands still and
 * chance repeats itself, so that every export has the same icons and tooltips. Everyone else gets
 * the real ones. {@link StillAgent} makes the game ask here.
 *
 * <p>One thread at a time can stop the clock, and another one waits. So the game never draws an icon
 * while a tooltip is read, which is also needed: both measure text with widths they share.
 */
public final class StillClock {

  /** Any date will do. */
  private static final long DATE = 1_600_000_000_000L;

  private static final long SEED = 187;

  /** Java's own numbers behind {@code new Random()}. */
  private static final AtomicLong UNIQUE = new AtomicLong(8682522807148012L);

  private static final MethodHandle HAS_GAUSSIAN = hasGaussian();

  /** Fair, because an icon follows on the last one without a pause. */
  private static final ReentrantLock TURN = new ReentrantLock(true);

  private static volatile Thread still;
  private static long moment;
  private static long created;

  /** Seeds that someone chose since the last stop, and the dice used since then. */
  private static final Set<Long> CHOSEN = new HashSet<>();
  private static final Set<Object> USED = Collections.newSetFromMap(new IdentityHashMap<>());

  /** Behind Math.random(), which the server also uses in between. */
  private static final Random RANDOM = new Random();

  /** Classes that keep the computer's clock, because the agent could not change them. */
  private static final Set<String> UNREAD = new ConcurrentSkipListSet<>();

  private StillClock() {}

  public static void cannotRead(String type) {
    UNREAD.add(type);
  }

  public static Set<String> unread() {
    return UNREAD;
  }

  /** Holds this thread at a moment. All dice start over with each call. */
  public static void stop(long milliseconds) {
    if (!TURN.isHeldByCurrentThread()) TURN.lock();
    moment = milliseconds;
    created = 0;
    CHOSEN.clear();
    USED.clear();
    still = Thread.currentThread();
    RANDOM.setSeed(SEED);
  }

  public static void start() {
    if (!TURN.isHeldByCurrentThread()) return;
    still = null;
    TURN.unlock();
  }

  public static boolean stopped() {
    return Thread.currentThread() == still;
  }

  // ------------------------------------------------------------ instead of the computer's clock

  public static long date() {
    return stopped() ? DATE + moment : System.currentTimeMillis();
  }

  public static long milliseconds() {
    return stopped() ? moment : System.nanoTime() / 1_000_000;
  }

  public static long nanoseconds() {
    return stopped() ? moment * 1_000_000 : System.nanoTime();
  }

  // ------------------------------------------------------------ instead of the keyboard

  /** Someone who types during an export must not open the long tooltips of some items. */
  public static boolean pressed(int key) {
    return false;
  }

  // ------------------------------------------------------------ instead of Math.random()

  public static double random() {
    return stopped() ? RANDOM.nextDouble() : Math.random();
  }

  // ------------------------------------------------------------ inside java.util.Random

  public static long unique() {
    return stopped() ? ++created : UNIQUE.updateAndGet(seed -> seed * 1181783497276652981L);
  }

  public static long uniqueTime() {
    return stopped() ? 0 : System.nanoTime();
  }

  /** Notes a seed that is being set. */
  public static long scramble(long seed) {
    long scrambled = (seed ^ 0x5DEECE66DL) & ((1L << 48) - 1);
    if (stopped()) CHOSEN.add(scrambled);
    return scrambled;
  }

  /** Dice from before the stop start over when they are first used, unless they got a new seed. */
  public static long seed(AtomicLong dice) {
    if (stopped() && USED.add(dice) && !CHOSEN.contains(dice.get())) dice.set(SEED);
    return dice.get();
  }

  /** Dice make two of these numbers at a time. One from before the stop doesn't count. */
  public static boolean hasGaussian(Random dice) {
    if (stopped() && USED.add(dice)) return false;
    try {
      return (boolean) HAS_GAUSSIAN.invokeExact(dice);
    } catch (Throwable error) {
      throw new IllegalStateException(error);
    }
  }

  private static MethodHandle hasGaussian() {
    try {
      Field field = Random.class.getDeclaredField("haveNextNextGaussian");
      field.setAccessible(true);
      return MethodHandles.lookup().unreflectGetter(field);
    } catch (ReflectiveOperationException error) {
      throw new IllegalStateException("This Java has another java.util.Random", error);
    }
  }
}
