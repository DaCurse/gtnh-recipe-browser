package com.github.dcysteine.nesql.exporter.render;

import codechicken.nei.ItemStackSet;
import codechicken.nei.guihook.GuiContainerManager;
import com.github.dcysteine.nesql.exporter.main.ExportAutomationController;
import com.github.dcysteine.nesql.still.StillClock;
import cpw.mods.fml.common.Loader;
import cpw.mods.fml.relauncher.ReflectionHelper;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import net.minecraft.client.Minecraft;
import net.minecraft.client.model.ModelBase;
import net.minecraft.client.renderer.OpenGlHelper;
import net.minecraft.client.renderer.RenderHelper;
import net.minecraft.client.renderer.entity.RenderItem;
import net.minecraft.client.renderer.entity.RenderManager;
import net.minecraft.client.renderer.entity.RendererLivingEntity;
import net.minecraft.client.renderer.texture.TextureAtlasSprite;
import net.minecraft.client.renderer.texture.TextureClock;
import net.minecraft.client.renderer.texture.TextureCompass;
import net.minecraft.client.renderer.texture.TextureManager;
import net.minecraft.client.renderer.texture.TextureMap;
import net.minecraft.client.resources.data.AnimationMetadataSection;
import net.minecraft.entity.player.EntityPlayer;
import net.minecraft.util.ResourceLocation;
import net.minecraft.util.Timer;
import net.minecraft.world.World;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL12;

/**
 * Draws every icon at the same moment and with the same settings, so that every export draws the
 * same pictures. An item can move by the computer's clock, by the world's time, by a count of ticks
 * that its mod keeps, by random numbers or because its texture moves.
 */
public final class IconMoment {

  /**
   * The moment, in ticks. Of the moments in the first ten seconds this one shows the most items
   * well: spinning ones aren't seen from their thin side, and those that fade are still there.
   */
  private static final int TICKS = 4;

  private static final long SEED = 187;

  /** Nanites are a cloud of specks in their first pictures. In this one they are a swarm. */
  private static final int SWARM = 20;

  /** Where the game and its mods count ticks for what they draw. */
  private static final List<Counter> COUNTERS = new ArrayList<>();

  /** Where Angelica keeps the time for glints, which it reads once per frame. */
  private static Method glints;

  /** Random numbers that mods make by themselves instead of with Java. */
  private static final List<Random> DICE = new ArrayList<>();

  /** What NEI couldn't draw. It draws fire for all items of the type from then on. */
  private final ItemStackSet failed = ReflectionHelper.getPrivateValue(
    GuiContainerManager.class,
    null,
    "renderingErrorItems"
  );

  private final Minecraft minecraft = Minecraft.getMinecraft();
  private final Timer timer = ReflectionHelper.getPrivateValue(
    Minecraft.class,
    minecraft,
    "timer",
    "field_71428_T"
  );

  /** What the game had before an icon. */
  private long worldTime;
  private long totalWorldTime;
  private int age;
  private final double[] place = new double[6];
  private float partialTicks;
  private int attributes;

  /** The textures that the game moves. */
  private List<Object> moving;

  /** A field that the game counts up in each tick or frame. */
  private static final class Counter {

    private final Object owner;
    private final Field field;
    /** Whether it holds the part of a tick that has passed, which is none. */
    private final boolean part;

    private Counter(Object owner, Field field, boolean part) {
      this.owner = owner;
      this.field = field;
      this.part = part;
    }

    private void set() {
      int value = part ? 0 : TICKS;
      try {
        if (field.getType() == int.class) field.setInt(owner, value);
        else if (field.getType() == long.class) field.setLong(owner, value);
        else field.setFloat(owner, value);
      } catch (IllegalAccessException error) {
        throw new IllegalStateException(error);
      }
    }
  }

  public IconMoment() {
    if (!COUNTERS.isEmpty()) return;
    ticks("CodeChickenCore", "codechicken.core.internal.CCCEventHandler", "renderTime");
    part("CodeChickenCore", "codechicken.core.internal.CCCEventHandler", "renderFrame");
    String draconic = "com.brandon3055.draconicevolution.DraconicEvolution";
    ticks("DraconicEvolution", draconic, "proxy.clientHandler.elapsedTicks");
    part("DraconicEvolution", draconic, "proxy.clientHandler.energyCrystalAlphaValue");
    ticks("endercore", "com.enderio.core.client.handlers.ClientHandler", "ticksElapsed");
    ticks("EnderIO", "crazypants.enderio.EnderIO", "proxy.clientTickCount");
    ticks("gregtech", "gregtech.GTMod", "proxy.mAnimationTick");
    part("gregtech", "gregtech.GTMod", "proxy.renderTickTime");
    ticks("gregtech", "gregtech.client.handler.CondensateAnimationTickHandler", "currentFrame");
    ticks("RandomThings", "lumien.randomthings.Client.ClientTickHandler", "counter");
    ticks("gadomancy", "makeo.gadomancy.client.events.ClientHandler", "ticks");
    String familiar = "makeo.gadomancy.client.util.FamiliarHandlerClient$PartialEntityFamiliar";
    ticks("gadomancy", familiar, "DUMMY_FAMILIAR.ticksExisted");
    ticks("gadomancy", familiar, "DUMMY_FAMILIAR.dummyEntity.field_70173_aa");
    ticks("MrTJPCoreMod", "mrtjp.core.render.RenderTicker$", "MODULE$.renderTime");
    part("MrTJPCoreMod", "mrtjp.core.render.RenderTicker$", "MODULE$.renderFrame");
    String botania = "vazkii.botania.client.core.handler.ClientTickHandler";
    ticks("Botania", botania, "ticksInGame");
    ticks("Botania", botania, "total");
    part("Botania", botania, "partialTicks");
    ticks(
      "avaritiaddons",
      "wanion.avaritiaddons.client.ClientConstants",
      "INFINITY_CHEST_ANIMATION.currentFrame"
    );
    findGlints();
    dice("ExtraUtilities", "com.rwtema.extrautils.helper.XURandom", "INSTANCE");
    dice("miscutils", "gtPlusPlus.core.lib.GTPPCore", "RANDOM");
    shapeSwarm();
  }

  private static void ticks(String mod, String type, String path) {
    count(mod, type, path, false);
  }

  private static void part(String mod, String type, String path) {
    count(mod, type, path, true);
  }

  /** The pack may lack a mod. One that counts elsewhere would move its icons unnoticed. */
  private static void count(String mod, String type, String path, boolean part) {
    if (!Loader.isModLoaded(mod)) return;
    try {
      Object object = null;
      Class<?> owner = Class.forName(type);
      String[] names = path.split("\\.");
      for (int index = 0; index < names.length - 1; index++) {
        object = field(owner, names[index]).get(object);
        owner = object.getClass();
      }
      COUNTERS.add(new Counter(object, field(owner, names[names.length - 1]), part));
    } catch (ReflectiveOperationException moved) {
      throw new IllegalStateException(
        mod + " no longer counts the ticks for its icons in " + type + "." + path,
        moved
      );
    }
  }

  private static void dice(String mod, String type, String name) {
    if (!Loader.isModLoaded(mod)) return;
    try {
      DICE.add((Random) field(Class.forName(type), name).get(null));
    } catch (ReflectiveOperationException moved) {
      throw new IllegalStateException(
        mod + " no longer has the random numbers for its icons in " + type + "." + name,
        moved
      );
    }
  }

  private static void findGlints() {
    if (!Loader.isModLoaded("angelica")) return;
    try {
      glints = Class.forName("com.gtnewhorizons.angelica.rendering.GlintClock").getMethod(
        "beginFrame",
        long.class
      );
    } catch (ReflectiveOperationException moved) {
      throw new IllegalStateException("Angelica keeps the time for glints elsewhere", moved);
    }
  }

  /** Mosquitoes get their places in the swarm when the game starts. This places them again. */
  private static void shapeSwarm() {
    if (!Loader.isModLoaded("TwilightForest")) return;
    StillClock.stop(TICKS * 50L);
    try {
      Class<?> swarm = Class.forName("twilightforest.entity.EntityTFMosquitoSwarm");
      Object renderer = RenderManager.instance.entityRenderMap.get(swarm);
      ModelBase model = (ModelBase) Class.forName(
        "twilightforest.client.model.ModelTFMosquitoSwarm"
      ).newInstance();
      ReflectionHelper.setPrivateValue(
        RendererLivingEntity.class,
        (RendererLivingEntity) renderer,
        model,
        "mainModel",
        "field_77045_g"
      );
    } catch (ReflectiveOperationException moved) {
      throw new IllegalStateException("TwilightForest draws its mosquitoes elsewhere", moved);
    } finally {
      StillClock.start();
    }
  }

  private static Field field(Class<?> type, String name) throws NoSuchFieldException {
    for (
      Class<?> owner = type;
      owner != null;
      owner = owner.getSuperclass()
    ) for (Field field : owner.getDeclaredFields())
      if (field.getName().equals(name)) {
        field.setAccessible(true);
        return field;
      }
    throw new NoSuchFieldException(type.getName() + "." + name);
  }

  // ------------------------------------------------------------ for all icons

  /** Shows one picture of every moving texture, nearly always the first, and keeps it there. */
  void holdTextures() {
    List<Object> ticking = tickingTextures();
    for (ResourceLocation name : new ResourceLocation[] {
      TextureMap.locationBlocksTexture,
      TextureMap.locationItemsTexture,
    }) {
      TextureMap map = (TextureMap) minecraft.getTextureManager().getTexture(name);
      GL11.glBindTexture(GL11.GL_TEXTURE_2D, map.getGlTextureId());
      List<TextureAtlasSprite> sprites = ReflectionHelper.getPrivateValue(
        TextureMap.class,
        map,
        "listAnimatedSprites",
        "field_94258_i"
      );
      for (TextureAtlasSprite sprite : sprites) {
        // The list has another order in each run, so every texture gets fresh dice.
        StillClock.stop(TICKS * 50L);
        rewind(sprite);
        StillClock.start();
      }
    }
    moving = new ArrayList<>(ticking);
    ticking.clear();
  }

  void releaseTextures() {
    // By now the game has loaded every class that draws an icon.
    if (!StillClock.unread().isEmpty()) throw new IllegalStateException(
      "The clock could not be stopped for " + StillClock.unread()
    );
    tickingTextures().addAll(moving);
  }

  private List<Object> tickingTextures() {
    return ReflectionHelper.getPrivateValue(
      TextureManager.class,
      minecraft.getTextureManager(),
      "listTickables",
      "field_110583_b"
    );
  }

  /** The texture's own code draws the picture, by stepping there from another one. */
  private static void rewind(TextureAtlasSprite sprite) {
    if (sprite instanceof TextureCompass) {
      set(sprite, -1, 0);
      ((TextureCompass) sprite).updateCompass(null, 0, 0, 0, true, true);
      return;
    }
    if (sprite instanceof TextureClock) {
      for (String field : new String[] { "field_94239_h", "field_94240_i" })
        ReflectionHelper.setPrivateValue(TextureClock.class, (TextureClock) sprite, 0D, field);
      set(sprite, -1, 0);
      sprite.updateAnimation();
      return;
    }
    AnimationMetadataSection animation = ReflectionHelper.getPrivateValue(
      TextureAtlasSprite.class,
      sprite,
      "animationMetadata",
      "field_110982_k"
    );
    if (animation == null) {
      rewindNeedle(sprite);
      return;
    }
    int frames =
      animation.getFrameCount() == 0 ? sprite.getFrameCount() : animation.getFrameCount();
    if (sprite.getIconName().endsWith("/nanites") && frames > SWARM) {
      set(sprite, SWARM - 1, Integer.MAX_VALUE - 1);
      sprite.updateAnimation();
      return;
    }
    int from = frames - 1;
    while (from > 0 && animation.getFrameIndex(from) == animation.getFrameIndex(0)) from--;
    for (; from < frames && from > 0; from++) {
      set(sprite, from, Integer.MAX_VALUE - 1);
      sprite.updateAnimation();
    }
  }

  /** Mods have compasses of their own, which spin at random without a target. */
  private static void rewindNeedle(TextureAtlasSprite sprite) {
    try {
      for (String name : new String[] { "currentAngle", "angleDelta" })
        field(sprite.getClass(), name).setDouble(sprite, 0);
    } catch (NoSuchFieldException other) {
      return;
    } catch (IllegalAccessException error) {
      throw new IllegalStateException(error);
    }
    set(sprite, -1, 0);
    sprite.updateAnimation();
  }

  private static void set(TextureAtlasSprite sprite, int frame, int ticks) {
    Class<TextureAtlasSprite> type = TextureAtlasSprite.class;
    ReflectionHelper.setPrivateValue(type, sprite, frame, "frameCounter", "field_110973_g");
    ReflectionHelper.setPrivateValue(type, sprite, ticks, "tickCounter", "field_110983_h");
  }

  // ------------------------------------------------------------ for an icon

  /** Stops the game's time until `leave`. */
  public void stop() {
    StillClock.stop(TICKS * 50L);
    World world = minecraft.theWorld;
    EntityPlayer player = minecraft.thePlayer;
    worldTime = world.getWorldTime();
    totalWorldTime = world.getTotalWorldTime();
    age = player.ticksExisted;
    place(player, true);
    partialTicks = timer.renderPartialTicks;
    attributes = GL11.glGetInteger(GL11.GL_ATTRIB_STACK_DEPTH);
    world.getWorldInfo().incrementTotalWorldTime(TICKS);
    world.getWorldInfo().setWorldTime(ExportAutomationController.NOON + TICKS);
    player.ticksExisted = TICKS;
    // Some mobs look at the player.
    player.posX = player.prevPosX = 0;
    player.posY = player.prevPosY = 100;
    player.posZ = player.prevPosZ = 0;
    timer.renderPartialTicks = 0;
    for (Counter counter : COUNTERS) counter.set();
    for (Random dice : DICE) dice.setSeed(SEED);
    try {
      if (glints != null) glints.invoke(null, TICKS * 50L);
    } catch (ReflectiveOperationException error) {
      throw new IllegalStateException(error);
    }
  }

  /**
   * Stops the game's time, undoes what the last icon left behind, and sets what an item in NEI's
   * panel gets.
   */
  void enter() {
    stop();
    failed.clear();
    GuiContainerManager.drawItems.zLevel = 0;
    GuiContainerManager.setColouredItemRender(false);
    RenderItem.renderInFrame = false;
    RenderManager.instance.playerViewX = 0;
    RenderManager.instance.playerViewY = 0;

    if (OpenGlHelper.shadersSupported) OpenGlHelper.func_153161_d(0);
    OpenGlHelper.setActiveTexture(OpenGlHelper.lightmapTexUnit);
    GL11.glMatrixMode(GL11.GL_TEXTURE);
    GL11.glLoadIdentity();
    GL11.glDisable(GL11.GL_TEXTURE_2D);
    OpenGlHelper.setActiveTexture(OpenGlHelper.defaultTexUnit);
    GL11.glLoadIdentity();
    GL11.glEnable(GL11.GL_TEXTURE_2D);
    OpenGlHelper.setLightmapTextureCoords(OpenGlHelper.lightmapTexUnit, 240f, 240f);

    GL11.glMatrixMode(GL11.GL_PROJECTION);
    GL11.glLoadIdentity();
    GL11.glOrtho(0.0, 1.0, 1.0, 0.0, -100.0, 100.0);
    GL11.glScaled(1 / 16.0, 1 / 16.0, 1 / 16.0);
    // It has to end with the model-view matrix. The drawing code expects it.
    GL11.glMatrixMode(GL11.GL_MODELVIEW);
    GL11.glLoadIdentity();

    // Without it, glass, frames and spawners show the backs of their far sides.
    GL11.glEnable(GL11.GL_CULL_FACE);
    GL11.glCullFace(GL11.GL_BACK);
    GL11.glFrontFace(GL11.GL_CCW);
    GL11.glEnable(GL11.GL_DEPTH_TEST);
    GL11.glDepthFunc(GL11.GL_LEQUAL);
    GL11.glDepthMask(true);
    GL11.glEnable(GL11.GL_ALPHA_TEST);
    GL11.glAlphaFunc(GL11.GL_GREATER, 0.1f);
    GL11.glDisable(GL11.GL_BLEND);
    OpenGlHelper.glBlendFunc(
      GL11.GL_SRC_ALPHA,
      GL11.GL_ONE_MINUS_SRC_ALPHA,
      GL11.GL_ONE,
      GL11.GL_ZERO
    );
    GL11.glDisable(GL11.GL_FOG);
    GL11.glDisable(GL11.GL_SCISSOR_TEST);
    GL11.glDisable(GL11.GL_STENCIL_TEST);
    GL11.glDisable(GL11.GL_POLYGON_OFFSET_FILL);
    // Tools of Extra Utilities would be dark without the first one, which NEI's pages have too.
    GL11.glEnable(GL11.GL_NORMALIZE);
    GL11.glEnable(GL12.GL_RESCALE_NORMAL);
    GL11.glShadeModel(GL11.GL_SMOOTH);
    GL11.glColorMask(true, true, true, true);
    GL11.glColor4f(1f, 1f, 1f, 1f);
    // Flat items that don't set their own are lit fully with this one.
    GL11.glNormal3f(0f, -1f, 0f);
    RenderHelper.enableGUIStandardItemLighting();
  }

  /** Keeps where the player is, or puts them back there. */
  private void place(EntityPlayer player, boolean keep) {
    if (keep) {
      place[0] = player.posX;
      place[1] = player.posY;
      place[2] = player.posZ;
      place[3] = player.prevPosX;
      place[4] = player.prevPosY;
      place[5] = player.prevPosZ;
      return;
    }
    player.posX = place[0];
    player.posY = place[1];
    player.posZ = place[2];
    player.prevPosX = place[3];
    player.prevPosY = place[4];
    player.prevPosZ = place[5];
  }

  /** The game's own time goes on. */
  public void leave() {
    // An item that couldn't be drawn leaves its settings on a stack that holds 32.
    for (
      int depth = GL11.glGetInteger(GL11.GL_ATTRIB_STACK_DEPTH);
      depth > attributes;
      depth--
    ) GL11.glPopAttrib();
    minecraft.theWorld.getWorldInfo().incrementTotalWorldTime(totalWorldTime);
    minecraft.theWorld.getWorldInfo().setWorldTime(worldTime);
    minecraft.thePlayer.ticksExisted = age;
    place(minecraft.thePlayer, false);
    timer.renderPartialTicks = partialTicks;
    StillClock.start();
  }
}
