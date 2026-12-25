package com.github.dcysteine.nesql.exporter.main;

import com.github.dcysteine.nesql.still.DrawTap;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.zip.Deflater;
import java.util.zip.DeflaterOutputStream;
import net.minecraft.client.renderer.OpenGlHelper;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL14;
import org.lwjgl.opengl.GL30;

/**
 * What the game draws for one mob, corner by corner, from {@link DrawTap}. Places and directions are
 * stored as if the mob stood upright on 0 and looked along z.
 */
final class MobRecording {

  /** How a screen shows a mob: where its feet are, its size, and how far it is turned. */
  static final class Pose {

    /** The size of the picture in GUI pixels, and how far it sees. */
    int width;
    int height;
    float sight;
    /** The bottom of the picture on the screen. */
    float bottom;
    float x;
    float y;
    float z;
    /** Pixels per block. */
    float scale;
    /** Degrees, around x and then around y. */
    double tilt;
    double turn;
    /** Where the light comes from: two directions, before the mob is turned. */
    double[][] lights;
  }

  /** Numbers per corner: a place in blocks, a texture place, the color without light, a direction. */
  private static final int CORNER = 12;
  private static final int TEXTURE = 3;
  private static final int COLOR = 5;
  private static final int NORMAL = 9;
  private static final float SAME_PLACE = 0.004f;
  private static final float SAME_COLOR = 0.012f;
  private static final float SAME_DIRECTION = 0.02f;
  /** RenderHelper.enableStandardItemLighting. */
  private static final double AMBIENT = 0.4;
  private static final double DIFFUSE = 0.6;
  /** Smaller textures are kept in one piece. Of an atlas only the parts are read. */
  private static final int SHEET = 1024;

  private static final class Draw {

    final JsonObject state = new JsonObject();
    int corners;
    int texture;
    int width;
    int height;
    boolean repeats;
    float[] values;
    int left;
    int top;
    int right;
    int bottom;
  }

  private final Pose pose;
  private final float[] lightmap;
  private final List<Draw> draws = new ArrayList<>();
  private Throwable failure;

  private MobRecording(Pose pose) {
    this.pose = pose;
    this.lightmap = readLightmap();
  }

  interface Drawing {
    void draw() throws Throwable;
  }

  /** Records everything that is drawn. Without a pose, it is only drawn. */
  static MobRecording of(Pose pose, Drawing drawing) throws Exception {
    MobRecording recording = new MobRecording(pose);
    if (pose != null) DrawTap.listen((corners, outputs, values) -> {
      // Screens hide errors.
      if (recording.failure != null) return;
      try {
        Draw draw = recording.draw(corners, outputs, values);
        if (draw != null) recording.draws.add(draw);
      } catch (Throwable error) {
        recording.failure = error;
      }
    });
    try {
      drawing.draw();
    } catch (Throwable error) {
      if (recording.failure == null) recording.failure = error;
    } finally {
      DrawTap.listen(null);
    }
    if (recording.failure != null) throw new IllegalStateException(recording.failure);
    return recording;
  }

  /** One draw with the settings it was drawn with, or null if it was empty. */
  private Draw draw(int corners, List<String> outputs, FloatBuffer values) {
    if (values != null && !values.hasRemaining()) return null;
    Draw draw = new Draw();
    draw.corners = corners;
    JsonObject state = draw.state;
    JsonArray others = new JsonArray();
    if (outputs == null) others.add(new JsonPrimitive("program"));
    else for (String output : outputs)
      if (!DrawTap.known(outputs).contains(output) && !output.startsWith("gl_")) others.add(
        new JsonPrimitive(output)
      );
    state.add("others", others);
    state.addProperty("corners", corners);
    boolean blend = GL11.glIsEnabled(GL11.GL_BLEND);
    state.add("blend", null);
    if (blend) state.add(
      "blend",
      pair(GL11.glGetInteger(GL14.GL_BLEND_SRC_RGB), GL11.glGetInteger(GL14.GL_BLEND_DST_RGB))
    );
    if (blend && GL11.glGetInteger(GL14.GL_BLEND_SRC_RGB) == GL11.GL_CONSTANT_ALPHA) {
      FloatBuffer constant = BufferUtils.createFloatBuffer(16);
      GL11.glGetFloat(GL14.GL_BLEND_COLOR, constant);
      state.addProperty("strength", constant.get(3));
    }
    state.add("alpha", null);
    if (GL11.glIsEnabled(GL11.GL_ALPHA_TEST)) state.add(
      "alpha",
      pair(GL11.glGetInteger(GL11.GL_ALPHA_TEST_FUNC), GL11.glGetFloat(GL11.GL_ALPHA_TEST_REF))
    );
    state.add("depth", null);
    if (GL11.glIsEnabled(GL11.GL_DEPTH_TEST)) state.add(
      "depth",
      pair(GL11.glGetInteger(GL11.GL_DEPTH_FUNC), GL11.glGetInteger(GL11.GL_DEPTH_WRITEMASK))
    );
    state.add("cull", null);
    if (GL11.glIsEnabled(GL11.GL_CULL_FACE)) state.add(
      "cull",
      pair(GL11.glGetInteger(GL11.GL_CULL_FACE_MODE), GL11.glGetInteger(GL11.GL_FRONT_FACE))
    );
    ByteBuffer mask = BufferUtils.createByteBuffer(16);
    GL11.glGetBoolean(GL11.GL_COLOR_WRITEMASK, mask);
    state.addProperty("colors", mask.get(0) != 0 && mask.get(1) != 0 && mask.get(2) != 0);
    if (values == null) {
      draw.values = new float[0];
      return draw;
    }

    List<CharSequence> known = DrawTap.known(outputs);
    boolean textured = known.contains(DrawTap.TEXTURE);
    if (textured) {
      int unit = GL11.glGetInteger(org.lwjgl.opengl.GL13.GL_ACTIVE_TEXTURE);
      OpenGlHelper.setActiveTexture(OpenGlHelper.defaultTexUnit);
      draw.texture = GL11.glGetInteger(GL11.GL_TEXTURE_BINDING_2D);
      draw.width = GL11.glGetTexLevelParameteri(GL11.GL_TEXTURE_2D, 0, GL11.GL_TEXTURE_WIDTH);
      draw.height = GL11.glGetTexLevelParameteri(GL11.GL_TEXTURE_2D, 0, GL11.GL_TEXTURE_HEIGHT);
      state.addProperty("mode", GL11.glGetTexEnvi(GL11.GL_TEXTURE_ENV, GL11.GL_TEXTURE_ENV_MODE));
      state.addProperty(
        "filter",
        GL11.glGetTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_MAG_FILTER)
      );
      state.add(
        "wrap",
        pair(
          GL11.glGetTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_WRAP_S),
          GL11.glGetTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_WRAP_T)
        )
      );
      OpenGlHelper.setActiveTexture(unit);
    }
    boolean lit = known.contains(DrawTap.NORMAL);
    if (GL11.glIsEnabled(GL11.GL_LIGHTING) && !lit) others.add(new JsonPrimitive("light"));
    state.addProperty("lit", lit);
    int stride = known.size() * 4;
    int count = values.remaining() / stride;
    draw.values = new float[count * CORNER];
    double turn = Math.toRadians(-pose.turn);
    double tilt = Math.toRadians(-pose.tilt);
    for (int corner = 0; corner < count; corner++) {
      int from = corner * stride;
      int to = corner * CORNER;
      float w = values.get(from + 3);
      double px = ((values.get(from) / w + 1) * pose.width) / 2;
      double py = pose.bottom - ((values.get(from + 1) / w + 1) * pose.height) / 2;
      double pz = (-values.get(from + 2) / w) * pose.sight;
      upright(
        (px - pose.x) / pose.scale,
        (pose.y - py) / pose.scale,
        (pz - pose.z) / pose.scale,
        tilt,
        turn,
        draw.values,
        to
      );
      int color = lit ? from + 4 * known.indexOf(DrawTap.UNLIT) : from + 4;
      for (int channel = 0; channel < 4; channel++) draw.values[to + COLOR + channel] = Math.max(
        0,
        Math.min(1, values.get(color + channel))
      );
      if (lit) {
        int at = from + 4 * known.indexOf(DrawTap.NORMAL);
        // The screen counts down, so the mob is drawn upside down.
        double[] normal = { values.get(at), -values.get(at + 1), values.get(at + 2) };
        check(normal, draw.values, to + COLOR, values, from + 4);
        upright(normal[0], normal[1], normal[2], tilt, turn, draw.values, to + NORMAL);
      }
      if (textured) {
        float q = values.get(from + 11);
        draw.values[to + TEXTURE] = values.get(from + 8) / q;
        draw.values[to + TEXTURE + 1] = values.get(from + 9) / q;
      }
      if (known.contains(DrawTap.LIGHTMAP)) {
        int at = from + 4 * known.indexOf(DrawTap.LIGHTMAP);
        float[] light = light(values.get(at), values.get(at + 1));
        for (int channel = 0; channel < 3; channel++) draw.values[to + COLOR + channel] *= light[
          channel
        ];
      }
    }
    return draw;
  }

  /** Undoes glRotatef(tilt, 1, 0, 0) and glRotatef(turn, 0, 1, 0). */
  private static void upright(
    double x,
    double y,
    double z,
    double tilt,
    double turn,
    float[] target,
    int at
  ) {
    double ty = y * Math.cos(tilt) - z * Math.sin(tilt);
    double tz = y * Math.sin(tilt) + z * Math.cos(tilt);
    target[at] = (float) (x * Math.cos(turn) + tz * Math.sin(turn));
    target[at + 1] = (float) ty;
    target[at + 2] = (float) (tz * Math.cos(turn) - x * Math.sin(turn));
  }

  /** Fails if the light isn't the one that the app has. */
  private void check(double[] normal, float[] colors, int color, FloatBuffer values, int lit) {
    double light = AMBIENT;
    for (double[] direction : pose.lights) {
      double toward = 0;
      for (int axis = 0; axis < 3; axis++) toward += normal[axis] * direction[axis];
      light += DIFFUSE * Math.max(0, toward);
    }
    for (int channel = 0; channel < 3; channel++) {
      double expected = Math.min(1, colors[color + channel] * light);
      if (
        Math.abs(expected - values.get(lit + channel)) > SAME_COLOR
      ) throw new IllegalStateException(
        "The light is another one: " + values.get(lit + channel) + " instead of " + expected
      );
    }
  }

  private static JsonArray pair(Number first, Number second) {
    JsonArray result = new JsonArray();
    result.add(new JsonPrimitive(first));
    result.add(new JsonPrimitive(second));
    return result;
  }

  // ------------------------------------------------------------ textures

  private static float[] readLightmap() {
    OpenGlHelper.setActiveTexture(OpenGlHelper.lightmapTexUnit);
    int texture = GL11.glGetInteger(GL11.GL_TEXTURE_BINDING_2D);
    OpenGlHelper.setActiveTexture(OpenGlHelper.defaultTexUnit);
    byte[] pixels = pixels(texture, 0, 0, 16, 16);
    float[] result = new float[pixels.length];
    for (int at = 0; at < pixels.length; at++) result[at] = (pixels[at] & 0xFF) / 255f;
    return result;
  }

  /** The game reads it smoothly and never beyond its edge. */
  private float[] light(float u, float v) {
    float x = Math.max(0, Math.min(15, u * 16 - 0.5f));
    float y = Math.max(0, Math.min(15, v * 16 - 0.5f));
    int left = (int) x;
    int top = (int) y;
    int right = Math.min(15, left + 1);
    int bottom = Math.min(15, top + 1);
    float[] result = new float[3];
    for (int channel = 0; channel < 3; channel++) {
      float above =
        lightmap[(top * 16 + left) * 4 + channel] * (1 - x + left) +
        lightmap[(top * 16 + right) * 4 + channel] * (x - left);
      float below =
        lightmap[(bottom * 16 + left) * 4 + channel] * (1 - x + left) +
        lightmap[(bottom * 16 + right) * 4 + channel] * (x - left);
      result[channel] = above * (1 - y + top) + below * (y - top);
    }
    return result;
  }

  /** Part of a texture, whose first row is the one at v = 0. */
  private static byte[] pixels(int texture, int left, int top, int width, int height) {
    int before = GL11.glGetInteger(GL30.GL_FRAMEBUFFER_BINDING);
    int reader = GL30.glGenFramebuffers();
    try {
      GL30.glBindFramebuffer(GL30.GL_FRAMEBUFFER, reader);
      GL30.glFramebufferTexture2D(
        GL30.GL_FRAMEBUFFER,
        GL30.GL_COLOR_ATTACHMENT0,
        GL11.GL_TEXTURE_2D,
        texture,
        0
      );
      if (
        GL30.glCheckFramebufferStatus(GL30.GL_FRAMEBUFFER) != GL30.GL_FRAMEBUFFER_COMPLETE
      ) throw new IllegalStateException("Texture " + texture + " cannot be read");
      ByteBuffer pixels = BufferUtils.createByteBuffer(width * height * 4);
      GL11.glPixelStorei(GL11.GL_PACK_ALIGNMENT, 1);
      GL11.glReadPixels(left, top, width, height, GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, pixels);
      byte[] result = new byte[pixels.capacity()];
      pixels.get(result);
      return result;
    } finally {
      GL30.glBindFramebuffer(GL30.GL_FRAMEBUFFER, before);
      GL30.glDeleteFramebuffers(reader);
    }
  }

  /** The texels a draw uses, or the whole texture if it goes beyond its edge. */
  private static void measure(Draw draw) {
    float[] low = { Float.MAX_VALUE, Float.MAX_VALUE };
    float[] high = { -Float.MAX_VALUE, -Float.MAX_VALUE };
    for (int at = 0; at < draw.values.length; at += CORNER) for (int axis = 0; axis < 2; axis++) {
      float value = draw.values[at + TEXTURE + axis] * (axis == 0 ? draw.width : draw.height);
      low[axis] = Math.min(low[axis], value);
      high[axis] = Math.max(high[axis], value);
    }
    float edge = 0.02f;
    draw.repeats =
      low[0] < -edge ||
      low[1] < -edge ||
      high[0] > draw.width + edge ||
      high[1] > draw.height + edge;
    draw.left = draw.repeats ? 0 : Math.max(0, (int) Math.floor(low[0] + edge));
    draw.top = draw.repeats ? 0 : Math.max(0, (int) Math.floor(low[1] + edge));
    draw.right = draw.repeats
      ? draw.width
      : Math.min(draw.width, Math.max(draw.left + 1, (int) Math.ceil(high[0] - edge)));
    draw.bottom = draw.repeats
      ? draw.height
      : Math.min(draw.height, Math.max(draw.top + 1, (int) Math.ceil(high[1] - edge)));
  }

  void store(JsonObject result) throws Exception {
    Map<Integer, int[]> sheets = new LinkedHashMap<>();
    for (Draw draw : draws) {
      if (draw.texture == 0 || draw.values.length == 0) continue;
      measure(draw);
      if (draw.width > SHEET || draw.height > SHEET) continue;
      int[] sheet = sheets.get(draw.texture);
      if (sheet == null) sheets.put(draw.texture, new int[] {
        draw.left,
        draw.top,
        draw.right,
        draw.bottom,
      });
      else {
        sheet[0] = Math.min(sheet[0], draw.left);
        sheet[1] = Math.min(sheet[1], draw.top);
        sheet[2] = Math.max(sheet[2], draw.right);
        sheet[3] = Math.max(sheet[3], draw.bottom);
      }
    }
    JsonArray textures = new JsonArray();
    Map<String, Integer> numbers = new LinkedHashMap<>();
    JsonArray rows = new JsonArray();
    for (Draw draw : draws) {
      JsonObject row = new JsonObject();
      for (Map.Entry<String, JsonElement> entry : draw.state.entrySet())
        row.add(entry.getKey(), entry.getValue());
      row.add("texture", null);
      int[] part = { 0, 0, 0, 0 };
      if (draw.texture != 0 && draw.values.length > 0) {
        part = sheets.containsKey(draw.texture)
          ? sheets.get(draw.texture)
          : new int[] { draw.left, draw.top, draw.right, draw.bottom };
        String key = draw.texture + Arrays.toString(part);
        if (!numbers.containsKey(key)) {
          numbers.put(key, textures.size());
          textures.add(texture(draw.texture, part));
        }
        row.addProperty("texture", numbers.get(key));
        row.addProperty("repeats", draw.repeats);
      }
      ByteBuffer bytes = ByteBuffer.allocate(draw.values.length * 4).order(ByteOrder.LITTLE_ENDIAN);
      for (int at = 0; at < draw.values.length; at++) {
        float value = draw.values[at];
        if (at % CORNER == TEXTURE) value = value * draw.width - part[0];
        else if (at % CORNER == TEXTURE + 1) value = value * draw.height - part[1];
        bytes.putFloat(value);
      }
      row.addProperty("values", packed(bytes.array()));
      rows.add(row);
    }
    result.add("textures", textures);
    result.add("draws", rows);
  }

  private static JsonObject texture(int texture, int[] part) throws Exception {
    JsonObject result = new JsonObject();
    int width = part[2] - part[0];
    int height = part[3] - part[1];
    result.addProperty("width", width);
    result.addProperty("height", height);
    result.addProperty("pixels", packed(pixels(texture, part[0], part[1], width, height)));
    return result;
  }

  private static String packed(byte[] bytes) throws Exception {
    ByteArrayOutputStream result = new ByteArrayOutputStream();
    try (
      DeflaterOutputStream out = new DeflaterOutputStream(result, new Deflater(Deflater.BEST_SPEED))
    ) {
      out.write(bytes);
    }
    return Base64.getEncoder().encodeToString(result.toByteArray());
  }

  // ------------------------------------------------------------ comparison

  /** What another recording of the mob differs in, or null. */
  String difference(MobRecording other, boolean full) {
    if (draws.size() != other.draws.size()) return (
      draws.size() + " and " + other.draws.size() + " draws"
    );
    TreeSet<String> found = new TreeSet<>();
    for (int at = 0; at < draws.size(); at++) {
      Draw one = draws.get(at);
      Draw two = other.draws.get(at);
      if (one.texture != two.texture) found.add("texture");
      if (!one.state.toString().equals(two.state.toString())) found.add("settings");
      if (one.values.length != two.values.length) {
        found.add("shape");
        continue;
      }
      for (int value = 0; value < one.values.length; value++) {
        int kind = value % CORNER;
        // Far from the middle, big mobs are less exact.
        float limit =
          kind < TEXTURE
            ? SAME_PLACE * Math.max(1, Math.abs(one.values[value]) / 4)
            : kind < COLOR
              ? 0.0005f
              : kind < NORMAL
                ? SAME_COLOR
                : SAME_DIRECTION;
        float difference = Math.abs(one.values[value] - two.values[value]);
        if (difference <= limit) continue;
        String what =
          kind < TEXTURE
            ? "places"
            : kind < COLOR
              ? "texture places"
              : kind < NORMAL
                ? "colors"
                : "directions";
        found.add(full ? what + " of draw " + at + " by " + difference : what);
        break;
      }
    }
    return found.isEmpty() ? null : String.join(", ", found);
  }

  /**
   * The corners that are elsewhere in one of the other poses, for each draw: their numbers, and then
   * their places in each pose.
   */
  JsonArray moves(List<MobRecording> poses) throws Exception {
    JsonArray result = new JsonArray();
    for (int at = 0; at < draws.size(); at++) {
      Draw rest = draws.get(at);
      List<Integer> moved = new ArrayList<>();
      for (MobRecording pose : poses) {
        Draw other = pose.draws.size() == draws.size() ? pose.draws.get(at) : null;
        if (
          other == null ||
          other.texture != rest.texture ||
          other.values.length != rest.values.length ||
          !other.state.toString().equals(rest.state.toString())
        ) throw new IllegalStateException("It is drawn in another way when it turns");
      }
      for (
        int corner = 0;
        corner < rest.values.length;
        corner += CORNER
      ) for (MobRecording pose : poses)
        if (moved(rest.values, pose.draws.get(at).values, corner)) {
          moved.add(corner);
          break;
        }
      ByteBuffer numbers = ByteBuffer.allocate(moved.size() * 4).order(ByteOrder.LITTLE_ENDIAN);
      ByteBuffer places = ByteBuffer.allocate(moved.size() * poses.size() * 12).order(
        ByteOrder.LITTLE_ENDIAN
      );
      for (int corner : moved) numbers.putInt(corner / CORNER);
      for (MobRecording pose : poses)
        for (int corner : moved)
          for (int axis = 0; axis < 3; axis++) places.putFloat(
            pose.draws.get(at).values[corner + axis]
          );
      JsonObject row = new JsonObject();
      row.addProperty("corners", packed(numbers.array()));
      row.addProperty("places", packed(places.array()));
      result.add(row);
    }
    return result;
  }

  private static boolean moved(float[] rest, float[] other, int corner) {
    for (int axis = 0; axis < 3; axis++) {
      float place = rest[corner + axis];
      if (
        Math.abs(place - other[corner + axis]) > SAME_PLACE * Math.max(1, Math.abs(place) / 4)
      ) return true;
    }
    return false;
  }
}
