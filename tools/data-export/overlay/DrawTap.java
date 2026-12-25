package com.github.dcysteine.nesql.still;

import java.lang.invoke.MethodHandle;
import java.lang.invoke.MethodHandles;
import java.lang.invoke.MethodType;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.IntBuffer;
import java.nio.ShortBuffer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Between Angelica, which does all drawing of the game, and OpenGL. A {@link Listener} gets the
 * corners of everything drawn, after the game's matrices, lights and texture coordinates have been
 * applied. {@link StillAgent} makes Angelica draw here.
 *
 * <p>OpenGL hands the corners out itself (transform feedback), if a program was told which values
 * before it was linked.
 */
public final class DrawTap {

  /** Values a program hands out, in this order. Each has four numbers. */
  public static final String POSITION = "gl_Position";
  public static final String COLOR = "v_Color";
  public static final String TEXTURE = "v_TexCoord0";
  public static final String LIGHTMAP = "v_TexCoord1";
  /** The color before the light, and the direction the light goes by. Only with the lights on. */
  public static final String UNLIT = "tap_Unlit";
  public static final String NORMAL = "tap_Normal";

  private static final String LIT = "  v_Color = vec4(clamp(color0, 0.0, 1.0), outAlpha);\n";
  private static final String OUTPUTS = "out vec4 v_Color;\n";

  private static final int CURRENT_PROGRAM = 0x8B8D;
  private static final int ATTACHED_SHADERS = 0x8B85;
  private static final int SHADER_TYPE = 0x8B4F;
  private static final int VERTEX_SHADER = 0x8B31;
  private static final int INTERLEAVED = 0x8C8C;
  private static final int FEEDBACK_BUFFER = 0x8C8E;
  private static final int PRIMITIVES_WRITTEN = 0x8C88;
  private static final int QUERY_RESULT = 0x8866;
  private static final int STREAM_READ = 0x88E1;
  private static final int LINES = 1;
  private static final int TRIANGLES = 4;

  private static final Pattern OUTPUT = Pattern.compile(
    "^\\s*(?:flat\\s+)?out\\s+\\w+\\s+(\\w+)\\s*;",
    Pattern.MULTILINE
  );

  public interface Listener {
    /**
     * Called after each draw, with the game's settings for it still in place.
     *
     * @param corners the number of corners per shape: 1, 2 or 3
     * @param outputs all values the program works out, or null if it isn't one of the game's own
     * @param values the known ones of them for every corner, or null with other programs
     */
    void drawn(int corners, List<String> outputs, FloatBuffer values);
  }

  /** Everything drawn on the thread that sets it goes there. */
  private static volatile Listener listener;
  private static volatile Thread thread;

  /** Set by the agent when it changes a class of Angelica. */
  public static volatile ClassLoader loader;

  private static final Map<Integer, List<String>> PROGRAMS = new HashMap<>();

  private static int buffer;
  private static int query;
  private static int shape;
  private static List<String> outputs;

  private DrawTap() {}

  public static void listen(Listener next) {
    thread = Thread.currentThread();
    listener = next;
  }

  // ------------------------------------------------------------ instead of OpenGL

  /** Programs that light what they draw also hand out what the light is worked out from. */
  public static void shaderSource(int shader, CharSequence source) {
    try {
      String text = source.toString();
      if (text.contains(LIT) && text.contains(OUTPUTS)) text = text
        .replace(OUTPUTS, OUTPUTS + "out vec4 " + UNLIT + ";\nout vec4 " + NORMAL + ";\n")
        .replace(
          LIT,
          LIT +
            "  " +
            UNLIT +
            " = " +
            (text.contains("vec4 matColor")
              ? "matColor"
              : "vec4(u_MaterialDiffuse.rgb, outAlpha)") +
            ";\n  " +
            NORMAL +
            " = vec4(normal, 0.0);\n"
        );
      Gl.SET_SOURCE.invokeExact(shader, (CharSequence) text);
    } catch (Throwable error) {
      throw rethrow(error);
    }
  }

  public static void linkProgram(int program) {
    try {
      tell(program);
      Gl.LINK.invokeExact(program);
    } catch (Throwable error) {
      throw rethrow(error);
    }
  }

  public static void drawArrays(int mode, int first, int count) {
    try {
      boolean tapped = begin(mode, count);
      Gl.ARRAYS.invokeExact(mode, first, count);
      if (tapped) end();
    } catch (Throwable error) {
      throw rethrow(error);
    }
  }

  public static void drawElements(int mode, int count, int type, long indices) {
    try {
      boolean tapped = begin(mode, count);
      Gl.ELEMENTS.invokeExact(mode, count, type, indices);
      if (tapped) end();
    } catch (Throwable error) {
      throw rethrow(error);
    }
  }

  public static void drawElements(int mode, ByteBuffer indices) {
    try {
      boolean tapped = begin(mode, indices.remaining());
      Gl.BYTES.invokeExact(mode, indices);
      if (tapped) end();
    } catch (Throwable error) {
      throw rethrow(error);
    }
  }

  public static void drawElements(int mode, ShortBuffer indices) {
    try {
      boolean tapped = begin(mode, indices.remaining());
      Gl.SHORTS.invokeExact(mode, indices);
      if (tapped) end();
    } catch (Throwable error) {
      throw rethrow(error);
    }
  }

  public static void drawElements(int mode, IntBuffer indices) {
    try {
      boolean tapped = begin(mode, indices.remaining());
      Gl.INTS.invokeExact(mode, indices);
      if (tapped) end();
    } catch (Throwable error) {
      throw rethrow(error);
    }
  }

  public static void multiDrawArrays(int mode, IntBuffer firsts, IntBuffer counts) {
    try {
      long count = 0;
      for (int at = counts.position(); at < counts.limit(); at++) count += counts.get(at);
      boolean tapped = begin(mode, count);
      Gl.MANY.invokeExact(mode, firsts, counts);
      if (tapped) end();
    } catch (Throwable error) {
      throw rethrow(error);
    }
  }

  public static void drawArraysInstanced(int mode, int first, int count, int times) {
    try {
      boolean tapped = begin(mode, (long) count * times);
      Gl.ARRAYS_INSTANCED.invokeExact(mode, first, count, times);
      if (tapped) end();
    } catch (Throwable error) {
      throw rethrow(error);
    }
  }

  public static void drawElementsInstanced(int mode, int count, int type, long indices, int times) {
    try {
      boolean tapped = begin(mode, (long) count * times);
      Gl.ELEMENTS_INSTANCED.invokeExact(mode, count, type, indices, times);
      if (tapped) end();
    } catch (Throwable error) {
      throw rethrow(error);
    }
  }

  public static void drawElementsBaseVertex(int mode, int count, int type, long indices, int base) {
    try {
      boolean tapped = begin(mode, count);
      Gl.ELEMENTS_BASE.invokeExact(mode, count, type, indices, base);
      if (tapped) end();
    } catch (Throwable error) {
      throw rethrow(error);
    }
  }

  // ------------------------------------------------------------ the corners

  /** Has the program hand out its values. It draws the same as before. */
  private static void tell(int program) throws Throwable {
    int count = (int) Gl.PROGRAM_NUMBER.invokeExact(program, ATTACHED_SHADERS);
    int[] shaders = new int[count];
    Gl.SHADERS.invokeExact(program, (int[]) null, shaders);
    List<String> found = new ArrayList<>();
    for (int shader : shaders) {
      if ((int) Gl.SHADER_NUMBER.invokeExact(shader, SHADER_TYPE) != VERTEX_SHADER) continue;
      Matcher output = OUTPUT.matcher((String) Gl.SOURCE.invokeExact(shader));
      while (output.find()) found.add(output.group(1));
    }
    synchronized (PROGRAMS) {
      PROGRAMS.remove(program);
      if (!found.contains(COLOR)) return;
      PROGRAMS.put(program, found);
    }
    List<CharSequence> names = known(found);
    Gl.HAND_OUT.invokeExact(program, names.toArray(new CharSequence[0]), INTERLEAVED);
  }

  /** The values the listener gets of a program. */
  public static List<CharSequence> known(List<String> outputs) {
    List<CharSequence> names = new ArrayList<>();
    names.add(POSITION);
    for (String name : new String[] { COLOR, TEXTURE, LIGHTMAP, UNLIT, NORMAL })
      if (outputs.contains(name)) names.add(name);
    return names;
  }

  /** Instances and strips give up to three corners for each one drawn. */
  private static boolean begin(int mode, long drawn) throws Throwable {
    if (listener == null || Thread.currentThread() != thread) return false;
    shape = mode == 0 ? 0 : mode <= 3 ? LINES : TRIANGLES;
    int program = (int) Gl.NUMBER.invokeExact(CURRENT_PROGRAM);
    synchronized (PROGRAMS) {
      outputs = PROGRAMS.get(program);
    }
    if (outputs == null) return true;
    buffer = (int) Gl.NEW_BUFFER.invokeExact();
    query = (int) Gl.NEW_QUERY.invokeExact();
    Gl.BIND_BASE.invokeExact(FEEDBACK_BUFFER, 0, buffer);
    Gl.ALLOCATE.invokeExact(
      FEEDBACK_BUFFER,
      3 * Math.max(1, drawn) * known(outputs).size() * 16L,
      STREAM_READ
    );
    Gl.BEGIN_QUERY.invokeExact(PRIMITIVES_WRITTEN, query);
    Gl.BEGIN.invokeExact(shape);
    return true;
  }

  private static void end() throws Throwable {
    int corners = shape == 0 ? 1 : shape == LINES ? 2 : 3;
    if (outputs == null) {
      listener.drawn(corners, null, null);
      return;
    }
    Gl.END.invokeExact();
    Gl.END_QUERY.invokeExact(PRIMITIVES_WRITTEN);
    int shapes = (int) Gl.QUERY_NUMBER.invokeExact(query, QUERY_RESULT);
    FloatBuffer values = ByteBuffer.allocateDirect(shapes * corners * known(outputs).size() * 16)
      .order(ByteOrder.nativeOrder())
      .asFloatBuffer();
    if (shapes > 0) Gl.READ.invokeExact(FEEDBACK_BUFFER, 0L, values);
    Gl.BIND_BASE.invokeExact(FEEDBACK_BUFFER, 0, 0);
    Gl.DELETE_BUFFER.invokeExact(buffer);
    Gl.DELETE_QUERY.invokeExact(query);
    listener.drawn(corners, outputs, values);
  }

  private static RuntimeException rethrow(Throwable error) {
    if (error instanceof Error) throw (Error) error;
    if (error instanceof RuntimeException) throw (RuntimeException) error;
    throw new IllegalStateException(error);
  }

  /** OpenGL itself. The game's class loader has it, which exists by the time Angelica draws. */
  private static final class Gl {

    static final MethodHandle SET_SOURCE = find(
      "GL20C.glShaderSource",
      void.class,
      int.class,
      CharSequence.class
    );
    static final MethodHandle LINK = find("GL20C.glLinkProgram", void.class, int.class);
    static final MethodHandle ARRAYS = find(
      "GL11C.glDrawArrays",
      void.class,
      int.class,
      int.class,
      int.class
    );
    static final MethodHandle ELEMENTS = find(
      "GL11C.glDrawElements",
      void.class,
      int.class,
      int.class,
      int.class,
      long.class
    );
    static final MethodHandle BYTES = find(
      "GL11C.glDrawElements",
      void.class,
      int.class,
      ByteBuffer.class
    );
    static final MethodHandle SHORTS = find(
      "GL11C.glDrawElements",
      void.class,
      int.class,
      ShortBuffer.class
    );
    static final MethodHandle INTS = find(
      "GL11C.glDrawElements",
      void.class,
      int.class,
      IntBuffer.class
    );
    static final MethodHandle MANY = find(
      "GL14C.glMultiDrawArrays",
      void.class,
      int.class,
      IntBuffer.class,
      IntBuffer.class
    );
    static final MethodHandle ARRAYS_INSTANCED = find(
      "GL31C.glDrawArraysInstanced",
      void.class,
      int.class,
      int.class,
      int.class,
      int.class
    );
    static final MethodHandle ELEMENTS_INSTANCED = find(
      "GL31C.glDrawElementsInstanced",
      void.class,
      int.class,
      int.class,
      int.class,
      long.class,
      int.class
    );
    static final MethodHandle ELEMENTS_BASE = find(
      "GL32C.glDrawElementsBaseVertex",
      void.class,
      int.class,
      int.class,
      int.class,
      long.class,
      int.class
    );

    static final MethodHandle NUMBER = find("GL11C.glGetInteger", int.class, int.class);
    static final MethodHandle PROGRAM_NUMBER = find(
      "GL20C.glGetProgrami",
      int.class,
      int.class,
      int.class
    );
    static final MethodHandle SHADER_NUMBER = find(
      "GL20C.glGetShaderi",
      int.class,
      int.class,
      int.class
    );
    static final MethodHandle SHADERS = find(
      "GL20C.glGetAttachedShaders",
      void.class,
      int.class,
      int[].class,
      int[].class
    );
    static final MethodHandle SOURCE = find("GL20C.glGetShaderSource", String.class, int.class);
    static final MethodHandle HAND_OUT = find(
      "GL30C.glTransformFeedbackVaryings",
      void.class,
      int.class,
      CharSequence[].class,
      int.class
    );
    static final MethodHandle NEW_BUFFER = find("GL15C.glGenBuffers", int.class);
    static final MethodHandle DELETE_BUFFER = find("GL15C.glDeleteBuffers", void.class, int.class);
    static final MethodHandle BIND_BASE = find(
      "GL30C.glBindBufferBase",
      void.class,
      int.class,
      int.class,
      int.class
    );
    static final MethodHandle ALLOCATE = find(
      "GL15C.glBufferData",
      void.class,
      int.class,
      long.class,
      int.class
    );
    static final MethodHandle READ = find(
      "GL15C.glGetBufferSubData",
      void.class,
      int.class,
      long.class,
      FloatBuffer.class
    );
    static final MethodHandle NEW_QUERY = find("GL15C.glGenQueries", int.class);
    static final MethodHandle DELETE_QUERY = find("GL15C.glDeleteQueries", void.class, int.class);
    static final MethodHandle BEGIN_QUERY = find(
      "GL15C.glBeginQuery",
      void.class,
      int.class,
      int.class
    );
    static final MethodHandle END_QUERY = find("GL15C.glEndQuery", void.class, int.class);
    static final MethodHandle QUERY_NUMBER = find(
      "GL15C.glGetQueryObjecti",
      int.class,
      int.class,
      int.class
    );
    static final MethodHandle BEGIN = find("GL30C.glBeginTransformFeedback", void.class, int.class);
    static final MethodHandle END = find("GL30C.glEndTransformFeedback", void.class);

    private static MethodHandle find(String method, Class<?> result, Class<?>... arguments) {
      int dot = method.indexOf('.');
      try {
        return MethodHandles.publicLookup().findStatic(
          Class.forName("org.lwjgl.opengl." + method.substring(0, dot), true, loader),
          method.substring(dot + 1),
          MethodType.methodType(result, arguments)
        );
      } catch (ReflectiveOperationException error) {
        throw new IllegalStateException("LWJGL has no " + method, error);
      }
    }
  }
}
