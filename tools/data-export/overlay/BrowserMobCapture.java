package com.github.dcysteine.nesql.exporter.main;

import betterquesting.api.utils.NBTConverter;
import betterquesting.api2.client.gui.controls.io.ValueFuncIO;
import betterquesting.api2.client.gui.misc.GuiRectangle;
import betterquesting.api2.client.gui.panels.content.PanelEntityPreview;
import com.github.dcysteine.nesql.still.DrawTap;
import com.github.dcysteine.nesql.still.StillClock;
import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.Reader;
import java.io.Writer;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.zip.Deflater;
import java.util.zip.DeflaterOutputStream;
import javax.imageio.ImageIO;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.ScaledResolution;
import net.minecraft.client.renderer.ActiveRenderInfo;
import net.minecraft.client.renderer.OpenGlHelper;
import net.minecraft.client.renderer.RenderHelper;
import net.minecraft.client.shader.Framebuffer;
import net.minecraft.entity.Entity;
import net.minecraft.entity.EntityList;
import net.minecraft.entity.player.EntityPlayer;
import net.minecraft.nbt.NBTTagCompound;
import net.minecraft.util.MathHelper;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL12;
import org.lwjgl.opengl.GL14;
import org.lwjgl.opengl.GL30;

/**
 * The mobs that quests ask for, as the quest book draws them.
 *
 * <p>The quest book's own panel draws each mob, and {@link DrawTap} hands out the corners of what
 * it draws. They are stored relative to the mob, in blocks, so that a page can turn it. The panel
 * lights a mob after turning it, so the light turns with it and one recording shows every side. A
 * second recording from another side proves that for each mob.
 */
final class BrowserMobCapture {

  private static final String REQUESTS = "nesql.mobs.requests";
  private static final String OUTPUT = "nesql.mobs.output";
  /** The game's own pictures, for comparison. */
  private static final String PICTURES = "nesql.mobs.pictures";

  /** The panel in the quest book, which is as wide as the page. */
  private static final int WIDTH = 256;
  private static final int HEIGHT = 64;
  private static final float DEPTH = 1000;
  private static final float PANEL_Z = 64;

  private static final float PITCH = 15;
  private static final float WISP_PITCH = 90;
  /** The other side from which each mob is drawn, also for its picture. */
  private static final float OTHER_YAW = 130;
  private static final int LATER = 1234;
  private static final int SETTLING_FRAMES = 60;

  /** Numbers per corner: a place in blocks, a texel, and a color. */
  private static final int CORNER = 9;
  private static final float SAME_PLACE = 0.004f;
  private static final float SAME_COLOR = 0.012f;
  /** Smaller textures are kept in one piece. Of an atlas only the parts are read. */
  private static final int SHEET = 1024;

  private static final class Draw {

    final JsonObject state = new JsonObject();
    int corners;
    int texture;
    int width;
    int height;
    boolean repeats;
    /** Place, texture position from 0 to 1, color. */
    float[] values;
    int left;
    int top;
    int right;
    int bottom;
  }

  private final Minecraft minecraft = Minecraft.getMinecraft();
  private final File pictures;
  private final ScaledResolution screen = new ScaledResolution(
    minecraft,
    minecraft.displayWidth,
    minecraft.displayHeight
  );
  private final Framebuffer buffer = new Framebuffer(
    WIDTH * screen.getScaleFactor(),
    HEIGHT * screen.getScaleFactor(),
    true
  );
  private float[] lightmap;

  private BrowserMobCapture() {
    String directory = System.getProperty(PICTURES);
    pictures = directory == null ? null : new File(directory);
  }

  static boolean enabled() {
    return System.getProperty(REQUESTS) != null;
  }

  static void capture() throws Exception {
    JsonObject requests;
    try (
      Reader reader = Files.newBufferedReader(
        new File(System.getProperty(REQUESTS)).toPath(),
        StandardCharsets.UTF_8
      )
    ) {
      requests = new JsonParser().parse(reader).getAsJsonObject();
    }
    BrowserMobCapture capture = new BrowserMobCapture();
    JsonArray mobs = new JsonArray();
    if (capture.pictures != null) Files.createDirectories(capture.pictures.toPath());
    capture.enter();
    try {
      for (JsonElement request : requests.getAsJsonArray("mobs")) {
        ExportProgress.tick();
        mobs.add(capture.mob(request.getAsJsonObject(), mobs.size()));
      }
    } finally {
      capture.leave();
    }
    JsonObject result = new JsonObject();
    result.addProperty("schemaVersion", 1);
    result.add("version", requests.get("version"));
    result.addProperty("pictureYaw", OTHER_YAW);
    result.add("mobs", mobs);
    Gson gson = new GsonBuilder().disableHtmlEscaping().serializeNulls().create();
    try (
      Writer writer = Files.newBufferedWriter(
        new File(System.getProperty(OUTPUT)).toPath(),
        StandardCharsets.UTF_8
      )
    ) {
      gson.toJson(result, writer);
    }
  }

  private JsonObject mob(JsonObject request, int number) {
    String name = request.get("name").getAsString();
    JsonObject result = new JsonObject();
    result.addProperty("name", name);
    if (request.has("nbt")) result.add("nbt", request.get("nbt"));
    // PanelTaskHunt and PanelTaskMeeting show only the name of a mob that isn't there.
    if (!EntityList.stringToClassMapping.containsKey(name)) {
      result.addProperty("missing", true);
      return result;
    }
    try {
      Entity entity = create(request, 0);
      if (entity == null) {
        result.addProperty("missing", true);
        return result;
      }
      result.addProperty("title", entity.getCommandSenderName());
      result.addProperty("width", entity.width);
      result.addProperty("height", entity.height);
      result.addProperty("pitch", pitch(entity));
      result.addProperty("half", half(entity));
      List<Draw> front = settled(request);
      // Also kept when a check fails, to see why.
      store(front, result);
      File picture = pictures == null ? null : new File(pictures, number + ".png");
      String turned = difference(front, record(request, OTHER_YAW, 0, picture), true);
      if (turned != null) throw new IllegalStateException(
        "It looks different from another side: " + turned
      );
      result.addProperty("moves", difference(front, record(request, 0, LATER, null), false));
    } catch (Throwable error) {
      ExportProgress.problem("Quest mob " + name, error);
      result.addProperty("error", String.valueOf(error));
    }
    return result;
  }

  /** Some models move a little with every frame until they reach their pose. */
  private List<Draw> settled(JsonObject request) throws Exception {
    List<Draw> last = record(request, 0, 0, null);
    for (int frame = 0; frame < SETTLING_FRAMES; frame++) {
      List<Draw> next = record(request, 0, 0, null);
      if (difference(last, next, false) == null) return next;
      last = next;
    }
    throw new IllegalStateException("It never stands still");
  }

  private Entity create(JsonObject request, int moment) {
    // Slimes choose their size at random, and some bosses their name.
    StillClock.stop(moment);
    try {
      Entity entity = EntityList.createEntityByName(
        request.get("name").getAsString(),
        minecraft.theWorld
      );
      if (entity != null && request.has("nbt")) entity.readFromNBT(
        NBTConverter.JSONtoNBT_Object(request.getAsJsonObject("nbt"), new NBTTagCompound(), true)
      );
      if (entity != null) entity.setEntityId(0);
      return entity;
    } finally {
      StillClock.start();
    }
  }

  // ------------------------------------------------------------ as PanelEntityPreview has it

  private static float pitch(Entity entity) {
    return EntityList.getEntityString(entity).contains("Wisp") ? WISP_PITCH : PITCH;
  }

  private static boolean half(Entity entity) {
    return EntityList.getEntityString(entity).equals("TwilightForest.Naga");
  }

  private static float scale(Entity entity) {
    float scale = Math.min(HEIGHT / 2f / entity.height, WIDTH / 2f / entity.width);
    return half(entity) ? scale / 2 : scale;
  }

  // ------------------------------------------------------------ drawing

  private int attributes;
  private float yaw;
  private float pitch;

  /** The settings that the quest book draws its panels with. */
  private void enter() {
    EntityPlayer player = minecraft.thePlayer;
    yaw = player.rotationYaw;
    pitch = player.rotationPitch;
    // Some mobs turn to the camera, which looks straight ahead.
    player.rotationYaw = player.prevRotationYaw = 0;
    player.rotationPitch = player.prevRotationPitch = 0;
    attributes = GL11.glGetInteger(GL11.GL_ATTRIB_STACK_DEPTH);
    GL11.glPushAttrib(GL11.GL_ALL_ATTRIB_BITS);
    GL11.glMatrixMode(GL11.GL_PROJECTION);
    GL11.glPushMatrix();
    GL11.glMatrixMode(GL11.GL_MODELVIEW);
    GL11.glPushMatrix();
  }

  private void leave() {
    buffer.deleteFramebuffer();
    minecraft.getFramebuffer().bindFramebuffer(true);
    for (
      int depth = GL11.glGetInteger(GL11.GL_ATTRIB_STACK_DEPTH);
      depth > attributes;
      depth--
    ) GL11.glPopAttrib();
    GL11.glMatrixMode(GL11.GL_PROJECTION);
    GL11.glPopMatrix();
    GL11.glMatrixMode(GL11.GL_MODELVIEW);
    GL11.glPopMatrix();
    RenderHelper.disableStandardItemLighting();
    EntityPlayer player = minecraft.thePlayer;
    player.rotationYaw = player.prevRotationYaw = yaw;
    player.rotationPitch = player.prevRotationPitch = pitch;
    ActiveRenderInfo.updateRenderInfo(player, minecraft.gameSettings.thirdPersonView == 2);
  }

  private void prepare() {
    buffer.setFramebufferColor(0, 0, 0, 0);
    buffer.framebufferClear();
    buffer.bindFramebuffer(true);
    GL11.glMatrixMode(GL11.GL_PROJECTION);
    GL11.glLoadIdentity();
    int bottom = screen.getScaledHeight();
    GL11.glOrtho(0, WIDTH, bottom, bottom - HEIGHT, -DEPTH, DEPTH);
    GL11.glMatrixMode(GL11.GL_MODELVIEW);
    GL11.glLoadIdentity();
    ActiveRenderInfo.updateRenderInfo(
      minecraft.thePlayer,
      minecraft.gameSettings.thirdPersonView == 2
    );

    OpenGlHelper.setActiveTexture(OpenGlHelper.lightmapTexUnit);
    GL11.glDisable(GL11.GL_TEXTURE_2D);
    OpenGlHelper.setActiveTexture(OpenGlHelper.defaultTexUnit);
    GL11.glEnable(GL11.GL_TEXTURE_2D);
    OpenGlHelper.setLightmapTextureCoords(OpenGlHelper.lightmapTexUnit, 240, 240);
    GL11.glEnable(GL11.GL_CULL_FACE);
    GL11.glCullFace(GL11.GL_BACK);
    GL11.glFrontFace(GL11.GL_CCW);
    GL11.glDisable(GL11.GL_DEPTH_TEST);
    GL11.glDepthFunc(GL11.GL_LEQUAL);
    GL11.glDepthMask(true);
    GL11.glEnable(GL11.GL_ALPHA_TEST);
    GL11.glAlphaFunc(GL11.GL_GREATER, 0.1f);
    // The page's background and text leave it on.
    GL11.glEnable(GL11.GL_BLEND);
    OpenGlHelper.glBlendFunc(
      GL11.GL_SRC_ALPHA,
      GL11.GL_ONE_MINUS_SRC_ALPHA,
      GL11.GL_ONE,
      GL11.GL_ONE_MINUS_SRC_ALPHA
    );
    GL11.glDisable(GL11.GL_FOG);
    GL11.glDisable(GL11.GL_LIGHTING);
    GL11.glDisable(GL11.GL_NORMALIZE);
    GL11.glDisable(GL12.GL_RESCALE_NORMAL);
    GL11.glShadeModel(GL11.GL_SMOOTH);
    GL11.glColorMask(true, true, true, true);
    GL11.glColor4f(1, 1, 1, 1);
  }

  /** Draws a new mob, so that nothing is left of the last time, and gives back what was drawn. */
  private List<Draw> record(JsonObject request, float yaw, int moment, File picture)
    throws Exception {
    Entity entity = create(request, moment);
    float exact = scale(entity);
    int scale = (int) exact;
    List<Draw> draws = new ArrayList<>();
    if (scale == 0) return draws;
    int top = screen.getScaledHeight() - HEIGHT;
    float x = WIDTH / 2;
    float y = top + HEIGHT / 2 + MathHelper.ceiling_float_int((entity.height * exact) / 2);
    float pitch = pitch(entity);
    Throwable[] failure = new Throwable[1];
    int depth;
    prepare();
    readLightmap();
    PanelEntityPreview panel = new PanelEntityPreview(
      new GuiRectangle(0, top, WIDTH, HEIGHT),
      entity
      // setRotationFixed changes nothing.
    ).setRotationDriven(new ValueFuncIO<>(() -> PITCH), new ValueFuncIO<>(() -> yaw));
    depth = GL11.glGetInteger(GL11.GL_MODELVIEW_STACK_DEPTH);
    StillClock.stop(moment);
    try {
      DrawTap.listen((corners, outputs, values) -> {
        // The panel hides errors.
        if (failure[0] != null) return;
        try {
          Draw draw = draw(corners, outputs, values, new float[] { x, y, scale, pitch, yaw });
          if (draw != null) draws.add(draw);
        } catch (Throwable error) {
          failure[0] = error;
        }
      });
      panel.drawPanel(0, 0, 1);
    } finally {
      DrawTap.listen(null);
      StillClock.start();
      for (
        int now = GL11.glGetInteger(GL11.GL_MODELVIEW_STACK_DEPTH);
        now > depth;
        now--
      ) GL11.glPopMatrix();
      GL11.glDisable(GL11.GL_SCISSOR_TEST);
    }
    if (failure[0] != null) throw new IllegalStateException(failure[0]);
    if (picture != null) photograph(picture);
    return draws;
  }

  /** One draw with the settings it was drawn with, or null if it was empty. */
  private Draw draw(int corners, List<String> outputs, FloatBuffer values, float[] place) {
    if (values != null && !values.hasRemaining()) return null;
    Draw draw = new Draw();
    draw.corners = corners;
    JsonObject state = draw.state;
    JsonArray others = new JsonArray();
    if (outputs == null) others.add(new com.google.gson.JsonPrimitive("program"));
    else for (String output : outputs)
      if (!DrawTap.known(outputs).contains(output) && !output.startsWith("gl_")) others.add(
        new com.google.gson.JsonPrimitive(output)
      );
    state.add("others", others);
    state.addProperty("corners", corners);
    boolean blend = GL11.glIsEnabled(GL11.GL_BLEND);
    state.add("blend", null);
    if (blend) state.add(
      "blend",
      pair(GL11.glGetInteger(GL14.GL_BLEND_SRC_RGB), GL11.glGetInteger(GL14.GL_BLEND_DST_RGB))
    );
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
    int stride = known.size() * 4;
    int count = values.remaining() / stride;
    draw.values = new float[count * CORNER];
    double angle = Math.toRadians(-place[4]);
    double tilt = Math.toRadians(-place[3]);
    for (int corner = 0; corner < count; corner++) {
      int from = corner * stride;
      int to = corner * CORNER;
      float w = values.get(from + 3);
      double px = ((values.get(from) / w + 1) * WIDTH) / 2;
      double py = screen.getScaledHeight() - ((values.get(from + 1) / w + 1) * HEIGHT) / 2;
      double pz = (-values.get(from + 2) / w) * DEPTH;
      double mx = (px - place[0]) / place[2];
      double my = (place[1] - py) / place[2];
      double mz = (pz - PANEL_Z) / place[2];
      double ty = my * Math.cos(tilt) - mz * Math.sin(tilt);
      double tz = my * Math.sin(tilt) + mz * Math.cos(tilt);
      draw.values[to] = (float) (mx * Math.cos(angle) + tz * Math.sin(angle));
      draw.values[to + 1] = (float) ty;
      draw.values[to + 2] = (float) (tz * Math.cos(angle) - mx * Math.sin(angle));
      for (int channel = 0; channel < 4; channel++) draw.values[to + 5 + channel] = values.get(
        from + 4 + channel
      );
      if (textured) {
        float q = values.get(from + 11);
        draw.values[to + 3] = values.get(from + 8) / q;
        draw.values[to + 4] = values.get(from + 9) / q;
      }
      if (known.contains(DrawTap.LIGHTMAP)) {
        int at = from + 4 * known.indexOf(DrawTap.LIGHTMAP);
        float[] light = light(values.get(at), values.get(at + 1));
        for (int channel = 0; channel < 3; channel++) draw.values[to + 5 + channel] *= light[
          channel
        ];
      }
    }
    return draw;
  }

  private static JsonArray pair(Number first, Number second) {
    JsonArray result = new JsonArray();
    result.add(new com.google.gson.JsonPrimitive(first));
    result.add(new com.google.gson.JsonPrimitive(second));
    return result;
  }

  // ------------------------------------------------------------ textures

  private void readLightmap() {
    OpenGlHelper.setActiveTexture(OpenGlHelper.lightmapTexUnit);
    int texture = GL11.glGetInteger(GL11.GL_TEXTURE_BINDING_2D);
    OpenGlHelper.setActiveTexture(OpenGlHelper.defaultTexUnit);
    byte[] pixels = pixels(texture, 0, 0, 16, 16);
    lightmap = new float[pixels.length];
    for (int at = 0; at < pixels.length; at++) lightmap[at] = (pixels[at] & 0xFF) / 255f;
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
      float value = draw.values[at + 3 + axis] * (axis == 0 ? draw.width : draw.height);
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

  private static void store(List<Draw> draws, JsonObject result) throws Exception {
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
        if (at % CORNER == 3) value = value * draw.width - part[0];
        else if (at % CORNER == 4) value = value * draw.height - part[1];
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

  // ------------------------------------------------------------ checks

  /** What two recordings of a mob differ in, or null. */
  private static String difference(List<Draw> first, List<Draw> second, boolean full) {
    if (first.size() != second.size()) return first.size() + " and " + second.size() + " draws";
    TreeSet<String> found = new TreeSet<>();
    for (int at = 0; at < first.size(); at++) {
      Draw one = first.get(at);
      Draw other = second.get(at);
      if (one.texture != other.texture) found.add("texture");
      if (!one.state.toString().equals(other.state.toString())) found.add("settings");
      if (one.values.length != other.values.length) {
        found.add("shape");
        continue;
      }
      for (int value = 0; value < one.values.length; value++) {
        int kind = value % CORNER;
        // Far from the middle, big mobs are less exact.
        float limit =
          kind < 3
            ? SAME_PLACE * Math.max(1, Math.abs(one.values[value]) / 4)
            : kind < 5
              ? 0.0005f
              : SAME_COLOR;
        float difference = Math.abs(one.values[value] - other.values[value]);
        if (difference <= limit) continue;
        String what = kind < 3 ? "places" : kind < 5 ? "texture places" : "colors";
        found.add(full ? what + " of draw " + at + " by " + difference : what);
        break;
      }
    }
    return found.isEmpty() ? null : String.join(", ", found);
  }

  private void photograph(File file) throws Exception {
    int width = buffer.framebufferWidth;
    int height = buffer.framebufferHeight;
    ByteBuffer pixels = BufferUtils.createByteBuffer(width * height * 4);
    buffer.bindFramebuffer(true);
    GL11.glPixelStorei(GL11.GL_PACK_ALIGNMENT, 1);
    GL11.glReadPixels(0, 0, width, height, GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, pixels);
    BufferedImage image = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
    for (int y = 0; y < height; y++) for (int x = 0; x < width; x++) {
      int at = ((height - 1 - y) * width + x) * 4;
      image.setRGB(
        x,
        y,
        ((pixels.get(at + 3) & 0xFF) << 24) |
          ((pixels.get(at) & 0xFF) << 16) |
          ((pixels.get(at + 1) & 0xFF) << 8) |
          (pixels.get(at + 2) & 0xFF)
      );
    }
    ImageIO.write(image, "png", file);
  }
}
