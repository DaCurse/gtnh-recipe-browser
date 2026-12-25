package com.github.dcysteine.nesql.exporter.main;

import betterquesting.api.utils.NBTConverter;
import betterquesting.api2.client.gui.controls.io.ValueFuncIO;
import betterquesting.api2.client.gui.misc.GuiRectangle;
import betterquesting.api2.client.gui.panels.content.PanelEntityPreview;
import com.github.dcysteine.nesql.still.StillClock;
import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;
import com.kuba6000.mobsinfo.loader.MobRecipeLoader;
import com.kuba6000.mobsinfo.nei.MobHandler;
import java.awt.geom.Rectangle2D;
import java.awt.image.BufferedImage;
import java.io.File;
import java.io.Reader;
import java.io.Writer;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import javax.imageio.ImageIO;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.ScaledResolution;
import net.minecraft.client.gui.inventory.GuiInventory;
import net.minecraft.client.renderer.ActiveRenderInfo;
import net.minecraft.client.renderer.OpenGlHelper;
import net.minecraft.client.renderer.RenderHelper;
import net.minecraft.client.shader.Framebuffer;
import net.minecraft.entity.Entity;
import net.minecraft.entity.EntityList;
import net.minecraft.entity.EntityLiving;
import net.minecraft.entity.EntityLivingBase;
import net.minecraft.entity.boss.BossStatus;
import net.minecraft.entity.player.EntityPlayer;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.nbt.NBTTagCompound;
import net.minecraft.util.MathHelper;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL12;

/**
 * The mobs that quests ask for, as the quest book draws them, and the mobs of Mob Info, as NEI draws
 * them.
 *
 * <p>The game's own code draws each mob, and {@link MobRecording} keeps it relative to the mob, so
 * that a page can turn and light it. The quest book only turns a mob as a whole, which a second
 * recording from another side proves. In Mob Info the mob looks at the mouse, so it is recorded
 * looking to all sides, as far as it can.
 */
final class BrowserMobCapture {

  private static final String REQUESTS = "nesql.mobs.requests";
  private static final String OUTPUT = "nesql.mobs.output";
  /** The game's own pictures, for comparison. */
  private static final String PICTURES = "nesql.mobs.pictures";

  /** The panel in the quest book, which is as wide as the page. Mob Info's box fits in it. */
  private static final int WIDTH = 256;
  private static final int HEIGHT = 64;
  private static final float DEPTH = 1000;
  private static final float PANEL_Z = 64;

  private static final float PITCH = 15;
  private static final float WISP_PITCH = 90;
  /** The other side from which each mob of a quest is drawn, also for its picture. */
  private static final float OTHER_YAW = 130;
  private static final int LATER = 1234;
  private static final int SETTLING_FRAMES = 60;

  /** MobUtils.renderMobPreview, where a mob stands before it is made to fit, and its size there. */
  private static final int ANCHOR_X = 31;
  private static final int ANCHOR_Y = 50;
  private static final int EYES = 25;
  private static final int MEASURE_SCALE = 20;
  /** GuiInventory. */
  private static final float INVENTORY_Z = 50;
  private static final float INVENTORY_LIGHT = 135;
  /**
   * How far to the left of the mob and above it the mouse is: as far as it can look, then where
   * horses stop turning their necks (20 degrees), and then two places in between to check.
   */
  private static final float FAR = 1_000_000;
  private static final float NECK = (float) (40 * Math.tan(1));
  private static final float[][] MOUSE = {
    { -FAR, -FAR },
    { 0, -FAR },
    { FAR, -FAR },
    { -FAR, 0 },
    { FAR, 0 },
    { -FAR, FAR },
    { 0, FAR },
    { FAR, FAR },
    { -NECK, -FAR },
    { NECK, -FAR },
    { -NECK, 0 },
    { NECK, 0 },
    { -NECK, FAR },
    { NECK, FAR },
    { 95, -60 },
    { -30, 18 },
  };
  /** The snow guardian wears another set of armor every second. */
  private static final String DRESSED = "TwilightForest.SnowGuardian";
  private static final int ARMOR_SETS = 4;
  private static final int[] ARMOR_SLOTS = { 0, 3, 4 };

  /** RenderHelper. */
  private static final double[][] LIGHTS = { { 0.2, 1, -0.7 }, { -0.2, 1, 0.7 } };

  private final Minecraft minecraft = Minecraft.getMinecraft();
  private final File pictures;
  private final ScaledResolution screen = new ScaledResolution(
    minecraft,
    minecraft.displayWidth,
    minecraft.displayHeight
  );
  private final int top = screen.getScaledHeight() - HEIGHT;
  private final Framebuffer buffer = new Framebuffer(
    WIDTH * screen.getScaleFactor(),
    HEIGHT * screen.getScaleFactor(),
    true
  );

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
    JsonArray quests = new JsonArray();
    JsonArray infos = new JsonArray();
    if (capture.pictures != null) Files.createDirectories(capture.pictures.toPath());
    capture.enter();
    try {
      for (JsonElement request : requests.getAsJsonArray("mobs")) {
        ExportProgress.tick();
        quests.add(capture.quest(request.getAsJsonObject(), quests.size()));
      }
      capture.infos(infos);
    } finally {
      capture.leave();
    }
    JsonArray mouse = new JsonArray();
    for (float[] place : MOUSE) {
      JsonArray pair = new JsonArray();
      for (float number : place) pair.add(new JsonPrimitive(number));
      mouse.add(pair);
    }
    JsonObject result = new JsonObject();
    result.addProperty("schemaVersion", 2);
    result.add("version", requests.get("version"));
    result.addProperty("questYaw", OTHER_YAW);
    result.add("quests", quests);
    result.add("infoMouse", mouse);
    result.add("infos", infos);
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

  private File picture(String name) {
    return pictures == null ? null : new File(pictures, name + ".png");
  }

  /** Some models move a little with every frame until they reach their pose. */
  private static MobRecording settled(Callable<MobRecording> record) throws Exception {
    MobRecording last = record.call();
    for (int frame = 0; frame < SETTLING_FRAMES; frame++) {
      MobRecording next = record.call();
      if (last.difference(next, false) == null) return next;
      last = next;
    }
    throw new IllegalStateException("It never stands still");
  }

  private static double[] turned(double[] light, double degrees) {
    double angle = Math.toRadians(degrees);
    return new double[] {
      light[0] * Math.cos(angle) + light[2] * Math.sin(angle),
      light[1],
      light[2] * Math.cos(angle) - light[0] * Math.sin(angle),
    };
  }

  private static double[] tilted(double[] light, double degrees) {
    double angle = Math.toRadians(degrees);
    return new double[] {
      light[0],
      light[1] * Math.cos(angle) - light[2] * Math.sin(angle),
      light[1] * Math.sin(angle) + light[2] * Math.cos(angle),
    };
  }

  private static double[] unit(double[] light) {
    double length = Math.sqrt(light[0] * light[0] + light[1] * light[1] + light[2] * light[2]);
    return new double[] { light[0] / length, light[1] / length, light[2] / length };
  }

  private MobRecording.Pose pose(float x, float y, float z, float scale) {
    MobRecording.Pose pose = new MobRecording.Pose();
    pose.width = WIDTH;
    pose.height = HEIGHT;
    pose.sight = DEPTH;
    pose.bottom = top + HEIGHT;
    pose.x = x;
    pose.y = y;
    pose.z = z;
    pose.scale = scale;
    return pose;
  }

  /** Draws, and leaves OpenGL as it was before a mob that fails halfway. */
  private MobRecording draw(MobRecording.Pose pose, int moment, MobRecording.Drawing drawing)
    throws Exception {
    int depth = GL11.glGetInteger(GL11.GL_MODELVIEW_STACK_DEPTH);
    StillClock.stop(moment);
    try {
      return MobRecording.of(pose, drawing);
    } finally {
      StillClock.start();
      GL11.glMatrixMode(GL11.GL_MODELVIEW);
      for (
        int now = GL11.glGetInteger(GL11.GL_MODELVIEW_STACK_DEPTH);
        now > depth;
        now--
      ) GL11.glPopMatrix();
      GL11.glDisable(GL11.GL_SCISSOR_TEST);
    }
  }

  // ------------------------------------------------------------ the quest book

  private JsonObject quest(JsonObject request, int number) {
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
      MobRecording front = settled(() -> panel(request, 0, 0, null));
      // Also kept when a check fails, to see why.
      front.store(result);
      String turned = front.difference(
        panel(request, OTHER_YAW, 0, picture("quest-" + number)),
        true
      );
      if (turned != null) throw new IllegalStateException(
        "It looks different from another side: " + turned
      );
      result.addProperty("changes", front.difference(panel(request, 0, LATER, null), false));
    } catch (Throwable error) {
      ExportProgress.problem("Quest mob " + name, error);
      result.addProperty("error", String.valueOf(error));
    }
    return result;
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
      // A new mob looks a few degrees to the side, at random. Straight ahead is what Mob Info has.
      if (entity instanceof EntityLivingBase) {
        EntityLivingBase mob = (EntityLivingBase) entity;
        mob.rotationYaw = mob.prevRotationYaw = 0;
        mob.rotationYawHead = mob.prevRotationYawHead = 0;
      }
      return entity;
    } finally {
      StillClock.start();
    }
  }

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

  /** Draws a new mob, so that nothing is left of the last time. */
  private MobRecording panel(JsonObject request, float yaw, int moment, File picture)
    throws Exception {
    Entity entity = create(request, moment);
    float exact = scale(entity);
    int scale = (int) exact;
    if (scale == 0) throw new IllegalStateException("The quest book draws nothing");
    MobRecording.Pose pose = pose(
      WIDTH / 2,
      top + HEIGHT / 2 + MathHelper.ceiling_float_int((entity.height * exact) / 2),
      PANEL_Z,
      scale
    );
    pose.tilt = pitch(entity);
    pose.turn = yaw;
    pose.lights = new double[LIGHTS.length][];
    for (int light = 0; light < LIGHTS.length; light++) pose.lights[light] = tilted(
      turned(unit(LIGHTS[light]), pose.turn),
      pose.tilt
    );
    // The page's background and text leave blending on.
    prepare(true);
    PanelEntityPreview panel = new PanelEntityPreview(
      new GuiRectangle(0, top, WIDTH, HEIGHT),
      entity
      // setRotationFixed changes nothing.
    ).setRotationDriven(new ValueFuncIO<>(() -> PITCH), new ValueFuncIO<>(() -> yaw));
    MobRecording result = draw(pose, moment, () -> panel.drawPanel(0, 0, 1));
    if (picture != null) photograph(picture);
    return result;
  }

  // ------------------------------------------------------------ Mob Info

  private void infos(JsonArray result) throws Exception {
    Class<?> utils = Class.forName("com.kuba6000.mobsinfo.api.utils.MobUtils");
    // The exporter compiles against an older Mob Info than the game ships.
    Method measure = utils.getMethod(
      "getMobSizeInGui",
      EntityLiving.class,
      int.class,
      int.class,
      int.class
    );
    Method preview = utils.getMethod(
      "renderMobPreview",
      EntityLiving.class,
      float.class,
      float.class,
      int.class,
      int.class
    );
    Map<Object, String> names = new IdentityHashMap<>();
    MobRecipeLoader.GeneralMobList.forEach((name, mob) -> names.put(mob.mob, name));
    float health = BossStatus.healthScale;
    int time = BossStatus.statusBarTime;
    String boss = BossStatus.bossName;
    boolean color = BossStatus.hasColorModifier;
    try {
      List<?> recipes = (List<?>) field(MobHandler.class, null, "cachedRecipes");
      if (recipes.isEmpty()) throw new IllegalStateException("Mob Info has no mobs yet");
      for (Object recipe : recipes) {
        EntityLiving mob = (EntityLiving) field(recipe.getClass(), recipe, "mob");
        String name = names.get(mob);
        if (name == null) throw new IllegalStateException("Mob Info has an unknown mob: " + mob);
        boolean dressed = DRESSED.equals(name);
        for (int set = 0; set < (dressed ? ARMOR_SETS : 1); set++) {
          ExportProgress.tick();
          if (dressed) dress(mob, set);
          result.add(info(name, mob, measure, preview, result.size()));
        }
      }
    } finally {
      BossStatus.healthScale = health;
      BossStatus.statusBarTime = time;
      BossStatus.bossName = boss;
      BossStatus.hasColorModifier = color;
    }
  }

  private static Object field(Class<?> type, Object instance, String name) throws Exception {
    Field field = type.getDeclaredField(name);
    field.setAccessible(true);
    return field.get(instance);
  }

  /** EntityTFSnowGuardian.addRandomArmor, without the dice. */
  private static void dress(EntityLiving mob, int set) throws Exception {
    Method armor = mob.getClass().getDeclaredMethod("makeItemForSlot", int.class, int.class);
    armor.setAccessible(true);
    for (int slot : ARMOR_SLOTS)
      mob.setCurrentItemOrArmor(slot, new ItemStack((Item) armor.invoke(mob, slot, set)));
  }

  private JsonObject info(
    String name,
    EntityLiving mob,
    Method measure,
    Method preview,
    int number
  ) {
    JsonObject result = new JsonObject();
    result.addProperty("name", name);
    try {
      EntityPlayer player = minecraft.thePlayer;
      mob.setPosition(player.posX, player.posY, player.posZ);
      mob.lastTickPosX = mob.posX;
      mob.lastTickPosY = mob.posY;
      mob.lastTickPosZ = mob.posZ;
      MobRecording front = settled(() -> inventory(mob, 0, 0, 0));
      // Also kept when a check fails, to see why.
      front.store(result);
      Rectangle2D bounds = bounds(mob, measure);
      result.addProperty("width", (int) bounds.getWidth());
      result.addProperty("height", (int) bounds.getHeight());
      result.addProperty("bottom", (int) (bounds.getY() + bounds.getHeight()) - top);
      List<MobRecording> poses = new ArrayList<>();
      for (float[] mouse : MOUSE) poses.add(settled(() -> inventory(mob, mouse[0], mouse[1], 0)));
      result.add("moves", front.moves(poses));
      settled(() -> inventory(mob, 0, 0, 0));
      result.addProperty("changes", front.difference(inventory(mob, 0, 0, LATER), false));
      if (pictures != null) {
        photograph(mob, preview, new float[] { 0, 0 }, picture("info-" + number));
        photograph(mob, preview, MOUSE[MOUSE.length - 1], picture("info-" + number + "-turned"));
      }
    } catch (Throwable error) {
      Throwable cause = error instanceof InvocationTargetException ? error.getCause() : error;
      ExportProgress.problem("Mob Info " + name, cause);
      result.addProperty("error", String.valueOf(cause));
    }
    return result;
  }

  /** A mob that needs more room than expected gets it, and the next measurement is right. */
  private Rectangle2D bounds(EntityLiving mob, Method measure) throws Exception {
    Rectangle2D last = null;
    for (int turn = 0; turn < SETTLING_FRAMES; turn++) {
      prepareInfo();
      StillClock.stop(0);
      try {
        // Either rectangle of LWJGL has the same numbers.
        Object found = measure.invoke(null, mob, ANCHOR_X, ANCHOR_Y, MEASURE_SCALE);
        Rectangle2D next = new Rectangle2D.Double(
          number(found, "getX"),
          number(found, "getY"),
          number(found, "getWidth"),
          number(found, "getHeight")
        );
        if (next.equals(last) && turn > 3) return next;
        last = next;
      } finally {
        StillClock.start();
      }
    }
    throw new IllegalStateException("Its size never stays the same");
  }

  private static double number(Object rectangle, String getter) throws Exception {
    return ((Number) rectangle.getClass().getMethod(getter).invoke(rectangle)).doubleValue();
  }

  private void prepareInfo() {
    prepare(false);
    GL11.glEnable(GL11.GL_DEPTH_TEST);
    GL11.glTranslatef(0, top, 0);
  }

  /** The mob looks to the side by half of what its head does, and tilts as much as its head. */
  private MobRecording inventory(EntityLiving mob, float left, float above, int moment)
    throws Exception {
    MobRecording.Pose pose = pose(ANCHOR_X, top + ANCHOR_Y, INVENTORY_Z, MEASURE_SCALE);
    pose.turn = -Math.atan(left / 40) * 20;
    pose.tilt = -Math.atan(above / 40) * 20;
    pose.lights = new double[LIGHTS.length][];
    for (int light = 0; light < LIGHTS.length; light++) pose.lights[light] = turned(
      unit(LIGHTS[light]),
      INVENTORY_LIGHT
    );
    prepareInfo();
    return draw(pose, moment, () ->
      GuiInventory.func_147046_a(ANCHOR_X, ANCHOR_Y, MEASURE_SCALE, left, above, mob)
    );
  }

  /** The whole preview of the game, with its size, place and edges. */
  private void photograph(EntityLiving mob, Method preview, float[] mouse, File file)
    throws Exception {
    // A moving model catches up first.
    for (int frame = 0; frame < 3; frame++) {
      prepareInfo();
      draw(null, 0, () ->
        preview.invoke(
          null,
          mob,
          0f,
          (float) top,
          ANCHOR_X - (int) mouse[0],
          top + ANCHOR_Y - EYES - (int) mouse[1]
        )
      );
    }
    photograph(file);
  }

  // ------------------------------------------------------------ drawing

  private int attributes;
  private float yaw;
  private float pitch;

  /** The camera looks straight ahead, because some mobs turn to it. */
  private void enter() {
    EntityPlayer player = minecraft.thePlayer;
    yaw = player.rotationYaw;
    pitch = player.rotationPitch;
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

  /** The settings that both screens draw a mob with. */
  private void prepare(boolean blend) {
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
    if (blend) GL11.glEnable(GL11.GL_BLEND);
    else GL11.glDisable(GL11.GL_BLEND);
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
