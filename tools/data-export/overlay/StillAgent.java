package com.github.dcysteine.nesql.still;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.IOException;
import java.lang.instrument.ClassFileTransformer;
import java.lang.instrument.Instrumentation;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.ProtectionDomain;
import java.util.HashMap;
import java.util.Map;
import java.util.Random;
import java.util.jar.JarFile;

/**
 * Java agent that makes the game and its mods ask {@link StillClock} wherever they ask for the time,
 * and Java's dice wherever they are thrown. No key is ever held down for them. LWJGL, the exporter
 * and the rest of Java keep the computer's clock. Angelica draws through {@link DrawTap}.
 */
public final class StillAgent implements ClassFileTransformer {

  private static final String CLOCK = "com/github/dcysteine/nesql/still/StillClock";
  private static final String TAP = "com/github/dcysteine/nesql/still/DrawTap";
  private static final String DICE = "java/util/Random";
  private static final String ANGELICA = "com/gtnewhorizons/angelica/";

  private static final String[] UNCHANGED = {
    "java/",
    "javax/",
    "jdk/",
    "sun/",
    "com/sun/",
    "org/lwjgl",
    "com/github/dcysteine/nesql/",
  };

  /** What a class uses, and the method of the clock or the tap that answers instead. */
  private static final Map<String, String> TIME = new HashMap<>();
  private static final Map<String, String> CHANCE = new HashMap<>();
  private static final Map<String, String> DRAWS = new HashMap<>();

  static {
    TIME.put("java/lang/System.currentTimeMillis()J", "date()J");
    TIME.put("java/lang/System.nanoTime()J", "nanoseconds()J");
    TIME.put("java/lang/Math.random()D", "random()D");
    for (String sys : new String[] { "org/lwjgl/Sys", "org/lwjglx/Sys" }) {
      TIME.put(sys + ".getTime()J", "milliseconds()J");
      TIME.put(sys + ".getNanoTime()J", "nanoseconds()J");
    }
    for (String keyboard : new String[] { "org/lwjgl/input/Keyboard", "org/lwjglx/input/Keyboard" })
      TIME.put(keyboard + ".isKeyDown(I)Z", "pressed(I)Z");
    CHANCE.put("java/util/Random.seedUniquifier()J", "unique()J");
    CHANCE.put("java/lang/System.nanoTime()J", "uniqueTime()J");
    CHANCE.put("java/util/Random.initialScramble(J)J", "scramble(J)J");
    CHANCE.put(
      "java/util/concurrent/atomic/AtomicLong.get()J",
      "seed(Ljava/util/concurrent/atomic/AtomicLong;)J"
    );
    CHANCE.put("java/util/Random.haveNextNextGaussianZ", "hasGaussian(Ljava/util/Random;)Z");
    draw("GL20", "shaderSource(ILjava/lang/CharSequence;)V");
    draw("GL20", "linkProgram(I)V");
    draw("GL11", "drawArrays(III)V");
    draw("GL11", "drawElements(IIIJ)V");
    draw("GL11", "drawElements(ILjava/nio/ByteBuffer;)V");
    draw("GL11", "drawElements(ILjava/nio/ShortBuffer;)V");
    draw("GL11", "drawElements(ILjava/nio/IntBuffer;)V");
    draw("GL14", "multiDrawArrays(ILjava/nio/IntBuffer;Ljava/nio/IntBuffer;)V");
    draw("GL31", "drawArraysInstanced(IIII)V");
    draw("GL31", "drawElementsInstanced(IIIJI)V");
    draw("GL32", "drawElementsBaseVertex(IIIJI)V");
  }

  /** LWJGL has each method in two classes. */
  private static void draw(String type, String method) {
    String name = ".gl" + Character.toUpperCase(method.charAt(0)) + method.substring(1);
    for (String suffix : new String[] { "", "C" })
      DRAWS.put("org/lwjgl/opengl/" + type + suffix + name, method);
  }

  public static void premain(String options, Instrumentation java) throws Exception {
    URI jar = StillAgent.class.getProtectionDomain().getCodeSource().getLocation().toURI();
    // Every class loader of the game finds the same clock there, and so does Java itself.
    java.appendToBootstrapClassLoaderSearch(new JarFile(new File(jar)));
    Class<?> clock = Class.forName(StillClock.class.getName(), true, null);
    java.addTransformer(new StillAgent(), true);
    java.retransformClasses(Random.class);
    check(clock);
  }

  /** Java ignores errors in a transformer, so this fails if the dice don't repeat themselves. */
  private static void check(Class<?> clock) throws Exception {
    Random dice = new Random();
    double[] thrown = new double[2];
    for (int turn = 0; turn < thrown.length; turn++) {
      clock.getMethod("stop", long.class).invoke(null, 0L);
      thrown[turn] = dice.nextDouble() + dice.nextGaussian() + new Random().nextDouble();
    }
    clock.getMethod("start").invoke(null);
    if (thrown[0] != thrown[1]) throw new IllegalStateException(
      "The export cannot control the random numbers of Java " + System.getProperty("java.version")
    );
  }

  @Override
  public byte[] transform(
    ClassLoader loader,
    String name,
    Class<?> previous,
    ProtectionDomain domain,
    byte[] type
  ) {
    try {
      if (DICE.equals(name)) return redirect(type, CHANCE, CLOCK);
      if (name == null) return null;
      for (String prefix : UNCHANGED) if (name.startsWith(prefix)) return null;
      byte[] timed = redirect(type, TIME, CLOCK);
      if (!name.startsWith(ANGELICA)) return timed;
      byte[] tapped = redirect(timed == null ? type : timed, DRAWS, TAP);
      if (tapped == null) return timed;
      DrawTap.loader = loader;
      return tapped;
    } catch (Throwable error) {
      // Java ignores it. IconMoment asks for the names and fails.
      StillClock.cannotRead(name);
      error.printStackTrace();
      return null;
    }
  }

  /**
   * Replaces calls by calls of another class. For static methods that takes new entries in the class's
   * table of names. A use of an object is as long and works the same as a static method that gets
   * the object, so only its first byte and its number change. Null means that nothing changed.
   */
  private static byte[] redirect(byte[] type, Map<String, String> targets, String receiver)
    throws IOException {
    ByteBuffer in = ByteBuffer.wrap(type);
    int count = in.getShort(8) & 0xFFFF;
    int[] entries = new int[count];
    int end = 10;
    for (int index = 1; index < count; index++) {
      entries[index] = end;
      switch (type[end]) {
        case 1: // Text
          end += 3 + (in.getShort(end + 1) & 0xFFFF);
          break;
        case 5: // Long and double count twice.
        case 6:
          end += 9;
          index++;
          break;
        case 7:
        case 8:
        case 16:
        case 19:
        case 20:
          end += 3;
          break;
        case 15:
          end += 4;
          break;
        default:
          end += 5;
      }
    }
    ByteArrayOutputStream added = new ByteArrayOutputStream();
    DataOutputStream out = new DataOutputStream(added);
    ByteBuffer changed = ByteBuffer.wrap(type.clone());
    int next = count;
    for (int index = 1; index < count; index++) {
      int member = entries[index];
      if (member == 0 || (type[member] != 9 && type[member] != 10)) continue;
      int owner = entries[in.getShort(member + 1) & 0xFFFF];
      int signature = entries[in.getShort(member + 3) & 0xFFFF];
      String shape = text(in, entries[in.getShort(signature + 3) & 0xFFFF]);
      String target = targets.get(
        text(in, entries[in.getShort(owner + 1) & 0xFFFF]) +
          "." +
          text(in, entries[in.getShort(signature + 1) & 0xFFFF]) +
          shape
      );
      if (target == null) continue;
      int split = target.indexOf('(');
      out.writeByte(1);
      out.writeUTF(receiver);
      out.writeByte(7);
      out.writeShort(next);
      out.writeByte(1);
      out.writeUTF(target.substring(0, split));
      out.writeByte(1);
      out.writeUTF(target.substring(split));
      out.writeByte(12);
      out.writeShort(next + 2);
      out.writeShort(next + 3);
      out.writeByte(10);
      out.writeShort(next + 1);
      out.writeShort(next + 4);
      if (target.substring(split).equals(shape)) {
        changed.putShort(member + 1, (short) (next + 1));
        changed.putShort(member + 3, (short) (next + 4));
      } else {
        byte use = (byte) (type[member] == 9 ? 0xB4 : 0xB6);
        for (int at = end; at < type.length - 2; at++) {
          if (type[at] != use || (in.getShort(at + 1) & 0xFFFF) != index) continue;
          changed.put(at, (byte) 0xB8);
          changed.putShort(at + 1, (short) (next + 5));
        }
      }
      next += 6;
    }
    if (next == count) return null;
    if (next > 0xFFFF) throw new IOException("Its table of names is full");
    changed.putShort(8, (short) next);
    ByteArrayOutputStream result = new ByteArrayOutputStream(type.length + added.size());
    result.write(changed.array(), 0, end);
    added.writeTo(result);
    result.write(changed.array(), end, type.length - end);
    return result.toByteArray();
  }

  private static String text(ByteBuffer in, int entry) {
    int length = in.getShort(entry + 1) & 0xFFFF;
    return new String(in.array(), entry + 3, length, StandardCharsets.UTF_8);
  }
}
