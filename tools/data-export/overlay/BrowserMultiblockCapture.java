package com.github.dcysteine.nesql.exporter.main;

import blockrenderer6343.client.utils.BRUtil;
import blockrenderer6343.client.utils.ConstructableData;
import blockrenderer6343.client.world.TrackedDummyWorld;
import blockrenderer6343.integration.gregtech.GTGuiMultiblockHandler;
import blockrenderer6343.integration.gregtech.GTNEIMultiblockHandler;
import blockrenderer6343.integration.nei.GuiMultiblockHandler;
import blockrenderer6343.integration.nei.MultiblockHandler;
import blockrenderer6343.integration.structurelib.StructureCompatGuiHandler;
import blockrenderer6343.integration.structurelib.StructureCompatNEIHandler;
import codechicken.nei.ItemList;
import codechicken.nei.PositionedStack;
import codechicken.nei.recipe.RecipeCatalysts;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.gtnewhorizon.gtnhlib.client.renderer.CapturingTessellator;
import com.gtnewhorizon.gtnhlib.client.renderer.TessellatorManager;
import com.gtnewhorizon.gtnhlib.client.renderer.cel.model.quad.ModelQuadView;
import com.gtnewhorizon.gtnhlib.util.CoordinatePacker;
import com.gtnewhorizon.structurelib.StructureEvent.StructureElementVisitedEvent;
import com.gtnewhorizon.structurelib.alignment.constructable.IConstructable;
import com.gtnewhorizon.structurelib.structure.IStructureElement;
import cpw.mods.fml.common.eventhandler.SubscribeEvent;
import cpw.mods.fml.relauncher.ReflectionHelper;
import gregtech.api.interfaces.metatileentity.IMetaTileEntity;
import gregtech.api.interfaces.tileentity.IGregTechTileEntity;
import gregtech.api.metatileentity.implementations.MTEHatch;
import gregtech.api.metatileentity.implementations.MTEMultiBlockBase;
import it.unimi.dsi.fastutil.longs.Long2LongOpenHashMap;
import it.unimi.dsi.fastutil.longs.LongIterator;
import it.unimi.dsi.fastutil.longs.LongOpenHashSet;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.zip.Deflater;
import java.util.zip.DeflaterOutputStream;
import javax.imageio.ImageIO;
import net.minecraft.block.Block;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiScreen;
import net.minecraft.client.renderer.OpenGlHelper;
import net.minecraft.client.renderer.RenderBlocks;
import net.minecraft.client.renderer.Tessellator;
import net.minecraft.client.renderer.texture.ITextureObject;
import net.minecraft.client.renderer.texture.SimpleTexture;
import net.minecraft.client.renderer.texture.TextureAtlasSprite;
import net.minecraft.client.renderer.texture.TextureManager;
import net.minecraft.client.renderer.texture.TextureMap;
import net.minecraft.client.renderer.tileentity.TileEntityRendererDispatcher;
import net.minecraft.client.resources.data.AnimationMetadataSection;
import net.minecraft.init.Blocks;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.tileentity.TileEntity;
import net.minecraft.util.IIcon;
import net.minecraft.util.MovingObjectPosition;
import net.minecraft.util.ResourceLocation;
import net.minecraft.util.Vec3;
import net.minecraftforge.common.MinecraftForge;
import net.minecraftforge.common.util.ForgeDirection;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;

/**
 * What the Multiblock Structure tab shows, as data.
 *
 * <p>The mod's own preview places each multiblock in its dummy world for every
 * setting of its sliders. This records the blocks, the quads the game draws
 * for them, their items, and what each position accepts. Pictures of the real
 * tab are saved for comparison.
 *
 * <p>Public because Forge's event handlers live in a class loader of their own.
 */
public final class BrowserMultiblockCapture {

  private static final String DIRECTORY = "nesql.multiblocks.directory";
  /** IDs of the controllers whose tab to photograph, separated by "|". */
  private static final String PICTURES = "nesql.multiblocks.pictures";
  /** The items that multiblocks show, which this writes and the export of all items reads. */
  private static final String GOODS = "nesql.multiblocks.goods";
  private static final String INSTRUMENT = "blockrenderer6343";
  /** Counts up when the files hold something else. tools/multiblocks/raw.ts has the same number. */
  private static final int FORMAT = 3;
  /** Every value of a slider is recorded up to this one. Longer sliders stop at the second one. */
  private static final int LONGEST_SLIDER = 128;
  private static final int CUT_SLIDER = 64;
  /** Random settings to check the result with, by number of sliders. */
  private static final int[] CHECKS = { 0, 12, 48 };
  private static final int PICTURE_WIDTH = 1000;
  private static final int PICTURE_HEIGHT = 1100;
  /** Frames NEI gets to lay out and draw its window. */
  private static final int PICTURE_TICKS = 12;
  private static final int SCAN_TIMEOUT_TICKS = 6_000;
  /** Where a look has the numbers of its block and model. What the position accepts comes first. */
  private static final int BLOCK = 44;
  private static final int MODEL = 20;
  private static final long ACCEPTED = (1L << MODEL) - 1;
  private static final long MODELS = ((1L << BLOCK) - 1) & ~ACCEPTED;
  /** How long one client tick records. */
  private static final long TICK_NANOS = 400_000_000L;
  /** Repeated uses of a remembered model or list that are worked out again to compare. */
  private static final int COMPARED = 64;
  private static final int COMPARED_LATER = 256;

  /** Private before BlockRenderer6343 1.4.25, which GTNH 2.9.0 has. */
  private static final Method SET_SLIDER = sliderSetter();

  private static BrowserMultiblockCapture instance;
  private static final List<Multiblock> all = new java.util.concurrent.CopyOnWriteArrayList<>();
  private static int scanTicks;

  static boolean enabled() {
    return System.getProperty(DIRECTORY) != null;
  }

  static boolean recording() {
    return instance != null;
  }

  /** Does one piece of work per client tick. True once everything is written. */
  static boolean tick() throws Exception {
    if (instance == null) instance = new BrowserMultiblockCapture(
      new File(System.getProperty(DIRECTORY))
    );
    ExportProgress.tick();
    BrowserMultiblockCapture recording = instance;
    boolean goesOn = false;
    try {
      goesOn = !recording.work();
      return !goesOn;
    } finally {
      if (!goesOn) recording.close();
    }
  }

  /** The two kinds of preview, with the protected members this needs. */
  private interface Preview {
    GuiMultiblockHandler handler();

    TrackedDummyWorld world();

    void show(Map<String, Integer> settings);

    void visited(IStructureElement<?> element, long position);

    IStructureElement<?> elementAt(long position);

    Object context();
  }

  private static ItemStack trigger(Map<String, Integer> settings, ItemStack original) {
    ItemStack trigger = original.copy();
    trigger.stackSize = settings.get("tier");
    return trigger;
  }

  /** Sets all sliders but the tier. The next build uses them. */
  private static void setSliders(GuiMultiblockHandler handler, Map<String, Integer> settings) {
    try {
      for (Map.Entry<String, Integer> setting : settings.entrySet())
        if (!setting.getKey().equals("tier")) SET_SLIDER.invoke(
          handler,
          setting.getKey(),
          setting.getValue(),
          false
        );
    } catch (ReflectiveOperationException error) {
      throw new IllegalStateException(error);
    }
  }

  private static final class GregTechPreview extends GTGuiMultiblockHandler implements Preview {

    @Override
    public GuiMultiblockHandler handler() {
      return this;
    }

    @Override
    public TrackedDummyWorld world() {
      return renderer.world;
    }

    @Override
    public void show(Map<String, Integer> settings) {
      trigger = BrowserMultiblockCapture.trigger(settings, getOriginalTriggerStack());
      setSliders(this, settings);
      initializeSceneRenderer(false);
    }

    /** A build visits positions many times, and only the last element of each counts. */
    @Override
    @SuppressWarnings({ "unchecked", "rawtypes" })
    public void visited(IStructureElement<?> element, long position) {
      ((Map) structureElementMap).put(position, element);
    }

    /** Which positions are hatches takes long to tell, so each element is asked once. */
    @Override
    @SuppressWarnings({ "unchecked", "rawtypes" })
    protected void placeMultiblock() {
      super.placeMultiblock();
      Map<Long, Integer> dots;
      Map<Integer, Set<Long>> groups;
      try {
        dots = (Map<Long, Integer>) field(GTGuiMultiblockHandler.class, "dotForPos").get(this);
        groups = (Map<Integer, Set<Long>>) field(
          GTGuiMultiblockHandler.class,
          "hatchGroupPositions"
        ).get(this);
      } catch (Exception error) {
        throw new IllegalStateException(error);
      }
      Map<Object, Integer> known = new IdentityHashMap<>();
      for (Map.Entry<Long, Object> visited : (
        (Map<Long, Object>) (Map) structureElementMap
      ).entrySet()) {
        long position = visited.getKey();
        Object element = visited.getValue();
        if (!known.containsKey(element)) {
          onElementAdded((IStructureElement) element, position);
          known.put(element, dots.containsKey(position) ? dots.get(position) : null);
          continue;
        }
        Integer dot = known.get(element);
        if (dot == null) continue;
        dots.put(position, dot);
        groups.get(dot).add(position);
      }
    }

    @Override
    public IStructureElement<?> elementAt(long position) {
      return (IStructureElement<?>) structureElementMap.get(position);
    }

    @Override
    public Object context() {
      return getContextObject();
    }
  }

  private static final class CompatPreview extends StructureCompatGuiHandler implements Preview {

    @Override
    public GuiMultiblockHandler handler() {
      return this;
    }

    @Override
    public TrackedDummyWorld world() {
      return renderer.world;
    }

    @Override
    public void show(Map<String, Integer> settings) {
      trigger = BrowserMultiblockCapture.trigger(settings, getOriginalTriggerStack());
      setSliders(this, settings);
      initializeSceneRenderer(false);
    }

    @Override
    @SuppressWarnings({ "unchecked", "rawtypes" })
    public void visited(IStructureElement<?> element, long position) {
      onElementAdded((IStructureElement) element, position);
      ((Map) structureElementMap).put(position, element);
    }

    @Override
    public IStructureElement<?> elementAt(long position) {
      return (IStructureElement<?>) structureElementMap.get(position);
    }

    @Override
    public Object context() {
      return getContextObject();
    }
  }

  private static final class Multiblock {

    final MultiblockHandler handler;
    final IConstructable constructable;
    final ItemStack controller;
    final String name;
    final String id;

    Multiblock(MultiblockHandler handler, IConstructable constructable) {
      this.handler = handler;
      this.constructable = constructable;
      this.controller = handler.getConstructableStack(constructable);
      this.name = controller.getDisplayName();
      this.id = BrowserNeiRegistryCapture.goodsId(controller);
    }

    /** Many share a name. */
    @Override
    public String toString() {
      return name + " (" + id + ")";
    }

    boolean gregtech() {
      return handler instanceof GTNEIMultiblockHandler;
    }

    ConstructableData data() {
      return ConstructableData.getTierData(constructable).setTierFromStack(controller);
    }
  }

  private final Minecraft minecraft = Minecraft.getMinecraft();
  private final File directory;
  private final Sprites sprites;
  private final RenderBlocks renderer = new RenderBlocks();
  private final Deque<Multiblock> waiting = new ArrayDeque<>();
  private final Deque<Multiblock> pictures = new ArrayDeque<>();
  /** How often a remembered model of a block was used, or -1 if they depend on the position. */
  private final Map<Integer, int[]> modelUses = new HashMap<>();
  /** A preview lists its blocks as NEI's catalysts, so these are what was there before. */
  private final Map<MultiblockHandler, List<ItemStack>> catalysts = new LinkedHashMap<>();
  private final JsonArray index = new JsonArray();
  private final Set<String> goods = new TreeSet<>();
  private Preview current;
  private boolean listed;
  private boolean finished;
  private int pictureTicks;
  private MultiblockHandler shown;
  private boolean complete;
  /** Width, height and scale of the window before the pictures. */
  private int[] window;

  private BrowserMultiblockCapture(File directory) throws Exception {
    this.directory = directory;
    directory.mkdirs();
    this.sprites = new Sprites();
    MinecraftForge.EVENT_BUS.register(this);
    ExportProgress.step("multiblock-scan");
  }

  /** The preview learns its elements from this event only while its window is open. */
  @SubscribeEvent
  public void onStructureElement(StructureElementVisitedEvent event) {
    if (current == null || !INSTRUMENT.equals(event.getInstrumentIdentifier())) return;
    current.visited(
      event.getElement(),
      CoordinatePacker.pack(event.getX(), event.getY(), event.getZ())
    );
  }

  private boolean work() throws Exception {
    if (!listed) {
      list();
      listed = true;
      return false;
    }
    long tickEnd = System.nanoTime() + TICK_NANOS;
    while (!waiting.isEmpty()) {
      Multiblock multiblock = waiting.poll();
      ExportProgress.step("multiblock " + multiblock);
      FailedSearches.setActive(true);
      try {
        capture(multiblock);
      } catch (Throwable error) {
        ExportProgress.problem("multiblock " + multiblock, error);
      } finally {
        current = null;
        FailedSearches.setActive(false);
      }
      if (waiting.isEmpty() || System.nanoTime() > tickEnd) return false;
    }
    if (!finished) {
      finished = true;
      // A single one that fails is a problem in the report. The export compares the count.
      if (index.size() * 10 < all.size() * 9) throw new IllegalStateException(
        "Recorded only " + index.size() + " of " + all.size() + " multiblocks"
      );
      ExportProgress.step("multiblock-textures");
      write("marks.json", marks());
      write("goods.json", new GsonBuilder().create().toJsonTree(goods));
      sprites.write(new File(directory, "sprites"));
      JsonObject contents = new JsonObject();
      contents.addProperty("format", FORMAT);
      contents.add("multiblocks", index);
      write("index.json", contents);
      ExportProgress.step("multiblock-pictures");
      return false;
    }
    if (!pictures.isEmpty()) {
      picture(pictures.peek());
      return false;
    }
    complete = true;
    return true;
  }

  /** Gives the game back as it was, also after a failure, because the export goes on in it. */
  private void close() throws Exception {
    instance = null;
    current = null;
    MinecraftForge.EVENT_BUS.unregister(this);
    CandidateTooltips.clear();
    FailedSearches.clear();
    Neighborhoods.STATES.clear();
    try {
      catalysts.forEach(MultiblockHandler::resetPositionedIngredients);
      minecraft.displayGuiScreen(null);
      if (window != null) resize(window[0], window[1], window[2]);
    } finally {
      // The export's own report then only has the problems of the export.
      ExportProgress.split(new File(directory, complete ? "report.json" : "failed.json"));
    }
  }

  /** Lists the multiblocks once the preview has found them. Called in every tick until then. */
  static boolean scanned() throws Exception {
    if (!all.isEmpty()) return true;
    // Loading the handlers starts their scans.
    MultiblockHandler gregtech = new GTNEIMultiblockHandler();
    MultiblockHandler compat = new StructureCompatNEIHandler();
    Map<?, ?> controllers = (Map<?, ?>) field(StructureCompatNEIHandler.class, "stacks").get(null);
    if (
      controllers == null ||
      components(GTNEIMultiblockHandler.class) == null ||
      components(StructureCompatNEIHandler.class) == null
    ) {
      if (++scanTicks > SCAN_TIMEOUT_TICKS) throw new IllegalStateException(
        "The multiblock preview did not finish scanning"
      );
      return false;
    }
    List<Multiblock> found = new ArrayList<>();
    for (Object constructable : GTNEIMultiblockHandler.multiblocksList)
      found.add(new Multiblock(gregtech, (IConstructable) constructable));
    List<Multiblock> others = new ArrayList<>();
    for (Object constructable : controllers.keySet())
      others.add(new Multiblock(compat, (IConstructable) constructable));
    others.sort(
      Comparator.<Multiblock, String>comparing(multiblock -> multiblock.name).thenComparing(
        multiblock -> multiblock.id
      )
    );
    found.addAll(others);
    if (found.isEmpty()) throw new IllegalStateException("The multiblock preview found nothing");
    all.addAll(found);
    return true;
  }

  /** The controller of the multiblock that the preview marks a recipe with, or null. */
  public static String controllerOf(String mark) {
    for (Multiblock multiblock : all) {
      Object marked = multiblock.constructable;
      String name =
        marked.getClass().getName() + "@" + Integer.toHexString(System.identityHashCode(marked));
      if (name.equals(mark)) return multiblock.id;
    }
    return null;
  }

  /** NEI hides some controllers, but the tabs of their blocks show them. */
  public static List<ItemStack> controllers() {
    List<ItemStack> items = new ArrayList<>();
    for (Multiblock multiblock : all) items.add(multiblock.controller);
    return items;
  }

  /** Every item that the recorded multiblocks show, from this run or an earlier one. */
  public static List<ItemStack> goods() throws IOException {
    List<ItemStack> items = new ArrayList<>();
    File file = new File(System.getProperty(GOODS));
    if (!file.exists()) {
      ExportProgress.problem(
        "items of multiblocks",
        new IllegalStateException("The recording has no list of them")
      );
      return items;
    }
    for (String id : new GsonBuilder()
      .create()
      .fromJson(
        new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8),
        String[].class
      )) {
      int name = id.indexOf(':') + 1;
      int meta = id.lastIndexOf(':');
      Item item = (Item) Item.itemRegistry.getObject(id.substring(name, meta));
      if (item == null) throw new IllegalStateException("The game has no item " + id);
      items.add(new ItemStack(item, 1, Integer.parseInt(id.substring(meta + 1))));
    }
    return items;
  }

  /** The ID of an item that a multiblock shows. Items with data of their own are kept by others. */
  private String shown(ItemStack stack) {
    String id = BrowserNeiRegistryCapture.goodsId(stack);
    if (!stack.hasTagCompound()) goods.add(id);
    return id;
  }

  /** Which multiblocks each item opens, by the preview's own item hash. */
  private static Map<?, ?> components(Class<?> handler) throws Exception {
    return (Map<?, ?>) field(handler, "multiBlockComponents").get(null);
  }

  private void keepCatalysts(MultiblockHandler handler) {
    List<ItemStack> items = new ArrayList<>();
    for (PositionedStack catalyst : RecipeCatalysts.getRecipeCatalysts(
      handler.getOverlayIdentifier()
    ))
      items.add(catalyst.item);
    catalysts.put(handler, items);
  }

  private void list() {
    Set<MultiblockHandler> handlers = new java.util.LinkedHashSet<>();
    for (Multiblock multiblock : all) handlers.add(multiblock.handler);
    handlers.forEach(this::keepCatalysts);
    waiting.addAll(all);
    Set<String> wanted = new HashSet<>(
      Arrays.asList(System.getProperty(PICTURES, "").split("\\|"))
    );
    for (Multiblock multiblock : all) if (wanted.contains(multiblock.id)) pictures.add(multiblock);
  }

  private static Preview open(Multiblock multiblock) {
    Preview preview = multiblock.gregtech() ? new GregTechPreview() : new CompatPreview();
    preview.handler().setOnCandidateChanged(ignored -> {});
    preview.handler().setOnIngredientChanged(ignored -> {});
    // Nothing shows the list of blocks here.
    try {
      field(GuiMultiblockHandler.class, "deferIngredientRefresh").setBoolean(
        preview.handler(),
        true
      );
    } catch (NoSuchFieldException older) {
      // BlockRenderer6343 before 1.4.25 makes the list after every build.
    } catch (Exception error) {
      throw new IllegalStateException(error);
    }
    return preview;
  }

  // Capture ------------------------------------------------------------------

  private void capture(Multiblock multiblock) throws Exception {
    ConstructableData data = multiblock.data();
    Preview preview = open(multiblock);
    current = preview;
    preview.handler().loadMultiblock(multiblock.constructable, multiblock.controller, data);

    Shapes shapes = new Shapes(preview);
    Map<String, Integer> limits = new LinkedHashMap<>();
    limits.put("tier", Math.max(1, recordedUpTo(data.getMaxTotalTier())));
    JsonArray controls = new JsonArray();
    controls.add(control("tier", 1, data.getMaxTotalTier(), false));
    Map<String, Integer> minimums = sliderMinimums(data);
    Map<String, Integer> ends = new LinkedHashMap<>();
    for (Object entry : ((Map<?, ?>) data.getChannelMaxTierMap()).entrySet()) {
      String channel = (String) ((Map.Entry<?, ?>) entry).getKey();
      int maximum = (Integer) ((Map.Entry<?, ?>) entry).getValue();
      Integer minimum = minimums.get(channel);
      controls.add(control(channel, minimum == null ? 0 : minimum, maximum, minimum != null));
      limits.put(channel, recordedUpTo(maximum));
      if (maximum > LONGEST_SLIDER) ends.put(channel, maximum);
    }

    JsonArray states = new States(preview, shapes, limits, ends).record();

    JsonObject result = new JsonObject();
    result.addProperty("name", multiblock.name);
    result.addProperty("handler", multiblock.handler.getClass().getName());
    result.addProperty("controller", multiblock.id);
    result.add("controls", controls);
    result.add("hints", hints(preview));
    result.add("components", componentItems(multiblock, data));
    shapes.write(result);
    result.add("states", states);
    String file = String.format("%03d.json", index.size());
    write(file, result);
    JsonObject entry = new JsonObject();
    entry.addProperty("name", multiblock.name);
    entry.addProperty("controller", multiblock.id);
    entry.addProperty("file", file);
    index.add(entry);
  }

  /** The first values of the sliders that a mod defines. Before GTNH 2.9.0 none could. */
  private static Map<String, Integer> sliderMinimums(ConstructableData data)
    throws ReflectiveOperationException {
    Map<String, Integer> minimums = new HashMap<>();
    Method definitions;
    try {
      definitions = ConstructableData.class.getMethod("getChannelDefinitions");
    } catch (NoSuchMethodException older) {
      return minimums;
    }
    Method minimum = Class.forName(
      "com.gtnewhorizon.structurelib.structure.IChannelDefinition"
    ).getMethod("getMinimumValue");
    for (Map.Entry<?, ?> entry : ((Map<?, ?>) definitions.invoke(data)).entrySet())
      minimums.put(
        (String) entry.getKey(),
        Math.max(1, (Integer) minimum.invoke(entry.getValue()))
      );
    return minimums;
  }

  private static int recordedUpTo(int maximum) {
    return maximum > LONGEST_SLIDER ? CUT_SLIDER : maximum;
  }

  private static JsonObject control(String key, int minimum, int maximum, boolean canBeUnset) {
    JsonObject control = new JsonObject();
    control.addProperty("key", key);
    control.addProperty("min", minimum);
    control.addProperty("max", recordedUpTo(maximum));
    control.addProperty("defined", canBeUnset);
    if (maximum > LONGEST_SLIDER) control.addProperty("cut", maximum);
    return control;
  }

  /**
   * The settings to record. Each slider mostly changes blocks of its own, so
   * every value alone tells what it does. Some sliders also change the shape,
   * which moves the blocks of the others: those are recorded together. So are
   * three that do together what no two of them tell.
   */
  private static final class States {

    private final Preview preview;
    private final Shapes shapes;
    private final Map<String, Integer> limits;
    /** The last values of sliders that are recorded in part. */
    private final Map<String, Integer> ends;
    private final Map<Map<String, Integer>, Long2LongOpenHashMap> looks = new LinkedHashMap<>();
    private final Map<String, LongOpenHashSet> changed = new HashMap<>();
    private final Map<String, List<Integer>> particular = new HashMap<>();
    private final JsonArray states = new JsonArray();
    private final List<Future<String>> packed = new ArrayList<>();

    States(Preview preview, Shapes shapes, Map<String, Integer> limits, Map<String, Integer> ends) {
      this.preview = preview;
      this.shapes = shapes;
      this.limits = limits;
      this.ends = ends;
    }

    JsonArray record() throws Exception {
      look(settings());
      for (String key : limits.keySet())
        for (int value = first(key); value <= limits.get(key); value++) look(settings(key, value));
      List<String> keys = new ArrayList<>(limits.keySet());
      for (int a = 0; a < keys.size(); a++) for (int b = a + 1; b < keys.size(); b++) for (
        int value = first(keys.get(a));
        value <= limits.get(keys.get(a));
        value++
      ) pair(keys.get(a), value, keys.get(b));
      for (int a = 0; a < keys.size(); a++) for (int b = a + 1; b < keys.size(); b++) for (
        int c = b + 1;
        c < keys.size();
        c++
      ) three(keys.get(a), keys.get(b), keys.get(c));
      // Any sliders at once, for the packer to check its result with.
      Random random = new Random(limits.hashCode());
      for (int left = CHECKS[Math.min(keys.size(), CHECKS.length) - 1]; left > 0; left--) {
        Map<String, Integer> all = settings();
        for (Map.Entry<String, Integer> limit : limits.entrySet()) {
          int first = limit.getKey().equals("tier") ? 1 : 0;
          int value = first + random.nextInt(limit.getValue() - first + 1);
          if (value > 0) all.put(limit.getKey(), value);
        }
        look(all);
      }
      for (String key : ends.keySet()) beyond(key);
      for (int i = 0; i < packed.size(); i++) states
        .get(i)
        .getAsJsonObject()
        .addProperty("cells", packed.get(i).get());
      return states;
    }

    private static int first(String key) {
      return key.equals("tier") ? 2 : 1;
    }

    private void pair(String shape, int value, String key) throws Exception {
      int maximum = limits.get(key);
      boolean independent =
        independent(shape, value, key, 1) && independent(shape, value, key, maximum);
      if (independent && touches(shape, value, key)) for (int other : particular(key))
        independent &= independent(shape, value, key, other);
      if (independent) return;
      for (int other = first(key); other <= maximum; other++) look(
        settings(shape, value, key, other)
      );
    }

    /** Whether a slider changes something next to the blocks of another one. */
    private boolean touches(String shape, int value, String key) throws Exception {
      LongOpenHashSet moved = new LongOpenHashSet();
      addDifferences(look(settings()), look(settings(shape, value)), moved);
      addDifferences(look(settings(shape, value)), look(settings()), moved);
      LongOpenHashSet positions = changed(key);
      for (LongIterator all = moved.iterator(); all.hasNext(); ) {
        long position = all.nextLong();
        for (int near = 0; near < 27; near++) if (
          positions.contains(near(position, near))
        ) return true;
      }
      return false;
    }

    /** One of the 27 positions around one, which is itself the 13th. */
    private static long near(long position, int number) {
      return CoordinatePacker.pack(
        CoordinatePacker.unpackX(position) + number / 9 - 1,
        CoordinatePacker.unpackY(position) + ((number / 3) % 3) - 1,
        CoordinatePacker.unpackZ(position) + (number % 3) - 1
      );
    }

    /**
     * The values with a block that looks at more around it than its own kind. Warded Glass, for
     * example, leaves out a face next to every block with the metadata 2.
     */
    private List<Integer> particular(String key) throws Exception {
      List<Integer> values = particular.get(key);
      if (values != null) return values;
      values = new ArrayList<>();
      for (int value = first(key); value <= limits.get(key); value++) {
        Long2LongOpenHashMap look = look(settings(key, value));
        Map<List<Long>, Long> models = new HashMap<>();
        for (LongIterator positions = changed(key).iterator(); positions.hasNext(); ) {
          long position = positions.nextLong();
          long block = look.get(position);
          if (block == -1) continue;
          long own = 0;
          for (int near = 0; near < 27; near++) if (
            look.get(near(position, near)) >> BLOCK == block >> BLOCK
          ) own |= 1L << near;
          Long other = models.putIfAbsent(Arrays.asList(block >> BLOCK, own), block & MODELS);
          if (other == null || other == (block & MODELS)) continue;
          values.add(value);
          break;
        }
      }
      particular.put(key, values);
      return values;
    }

    /**
     * Two sliders can do something together that also depends on a third one, such as a capacitor
     * that is too strong for the glass, at every height. Then all pairs of values that fill the same
     * positions with the same choices are alike. The first and the last of them are recorded with
     * every value of the third slider.
     */
    private void three(String shape, String second, String third) throws Exception {
      int maximum = limits.get(shape);
      if (maximum < first(shape)) return;
      Map<Long, Map<String, Integer>> firsts = new LinkedHashMap<>();
      Map<Long, Map<String, Integer>> lasts = new LinkedHashMap<>();
      for (int value = first(second); value <= limits.get(second); value++) for (
        int other = first(third);
        other <= limits.get(third);
        other++
      ) {
        Map<String, Integer> pair = settings(second, value, third, other);
        Long2LongOpenHashMap look = looks.get(pair);
        if (look == null) continue;
        firsts.putIfAbsent(choices(look), pair);
        lasts.put(choices(look), pair);
      }
      Set<Map<String, Integer>> pairs = new java.util.LinkedHashSet<>(firsts.values());
      pairs.addAll(lasts.values());
      boolean follows = true;
      for (Map<String, Integer> pair : pairs)
        follows =
          follows && follows(shape, maximum, second, pair.get(second), third, pair.get(third));
      if (follows) return;
      for (Map<String, Integer> pair : pairs)
        for (int value = first(shape); value <= maximum; value++) look(with(pair, shape, value));
    }

    /** What all positions accept, as one number. */
    private static long choices(Long2LongOpenHashMap look) {
      long sum = 0;
      for (LongIterator positions = look.keySet().iterator(); positions.hasNext(); ) {
        long position = positions.nextLong();
        sum += new Random(position * 31 + (look.get(position) & ACCEPTED)).nextLong();
      }
      return sum;
    }

    private static Map<String, Integer> with(Map<String, Integer> settings, String key, int value) {
      Map<String, Integer> result = new LinkedHashMap<>(settings);
      result.put(key, value);
      return result;
    }

    /**
     * Whether the third slider does what it does together with one of the others, which is how the
     * packer combines them. Blocks, models and what they accept can follow different ones.
     */
    private boolean follows(
      String first,
      int firstValue,
      String second,
      int secondValue,
      String third,
      int thirdValue
    ) throws Exception {
      Long2LongOpenHashMap both = look(settings(first, firstValue, second, secondValue));
      Long2LongOpenHashMap actual = look(
        with(settings(first, firstValue, second, secondValue), third, thirdValue)
      );
      long wrong = -1;
      for (Map<String, Integer> source : Arrays.asList(
        settings(first, firstValue),
        settings(second, secondValue),
        settings()
      )) {
        Long2LongOpenHashMap without = look(source);
        Long2LongOpenHashMap with = look(with(source, third, thirdValue));
        Long2LongOpenHashMap parts = new Long2LongOpenHashMap();
        for (int value = first(third); value <= limits.get(third); value++) {
          Long2LongOpenHashMap other = looks.get(with(source, third, value));
          if (other == null) continue;
          LongOpenHashSet positions = new LongOpenHashSet();
          addDifferences(without, other, positions);
          addDifferences(other, without, positions);
          for (LongIterator all = positions.iterator(); all.hasNext(); ) {
            long position = all.nextLong();
            parts.put(
              position,
              parts.get(position) | parts(without.get(position) ^ other.get(position))
            );
          }
        }
        LongOpenHashSet positions = new LongOpenHashSet(both.keySet());
        positions.addAll(actual.keySet());
        positions.addAll(parts.keySet());
        long different = 0;
        for (LongIterator all = positions.iterator(); all.hasNext(); ) {
          long position = all.nextLong();
          long part = parts.get(position);
          long expected = (both.get(position) & ~part) | (with.get(position) & part);
          different |= parts(expected ^ actual.get(position));
        }
        wrong &= different;
      }
      return wrong == 0;
    }

    /** All bits of the numbers of a look that differ. */
    private static long parts(long difference) {
      return (
        (difference >> BLOCK != 0 ? -1L << BLOCK : 0) |
        ((difference & MODELS) != 0 ? MODELS : 0) |
        ((difference & ACCEPTED) != 0 ? ACCEPTED : 0)
      );
    }

    /** Settings that the packer builds from the recorded part of a long slider, to check them. */
    private void beyond(String key) throws Exception {
      int end = ends.get(key);
      int middle = (limits.get(key) + end) / 2;
      look(settings(key, middle));
      look(settings(key, end));
      Random random = new Random(end);
      for (int value : new int[] { middle, middle + 1, end }) {
        Map<String, Integer> all = settings(key, value);
        for (Map.Entry<String, Integer> limit : limits.entrySet())
          if (!limit.getKey().equals(key)) all.put(
            limit.getKey(),
            value == end ? limit.getValue() : 1 + random.nextInt(limit.getValue())
          );
        look(all);
      }
    }

    /** Whether both sliders together do what each of them does alone. */
    private boolean independent(String shape, int value, String key, int other) throws Exception {
      Long2LongOpenHashMap alone = look(settings(key, other));
      Long2LongOpenHashMap expected = new Long2LongOpenHashMap(look(settings(shape, value)));
      for (LongIterator positions = changed(key).iterator(); positions.hasNext(); ) {
        long position = positions.nextLong();
        long look = alone.get(position);
        if (look == -1) expected.remove(position);
        else expected.put(position, look);
      }
      return expected.equals(look(settings(shape, value, key, other)));
    }

    /** The positions that any value of a slider changes. */
    private LongOpenHashSet changed(String key) throws Exception {
      LongOpenHashSet positions = changed.get(key);
      if (positions != null) return positions;
      Long2LongOpenHashMap base = look(settings());
      positions = new LongOpenHashSet();
      for (int value = first(key); value <= limits.get(key); value++) {
        Long2LongOpenHashMap alone = look(settings(key, value));
        addDifferences(base, alone, positions);
        addDifferences(alone, base, positions);
      }
      changed.put(key, positions);
      return positions;
    }

    private static void addDifferences(
      Long2LongOpenHashMap from,
      Long2LongOpenHashMap to,
      LongOpenHashSet positions
    ) {
      for (LongIterator keys = from.keySet().iterator(); keys.hasNext(); ) {
        long position = keys.nextLong();
        if (from.get(position) != to.get(position)) positions.add(position);
      }
    }

    private Long2LongOpenHashMap look(Map<String, Integer> settings) throws Exception {
      Long2LongOpenHashMap look = looks.get(settings);
      if (look != null) return look;
      ExportProgress.tick();
      preview.show(settings);
      look = new Long2LongOpenHashMap();
      look.defaultReturnValue(-1);
      JsonObject set = new JsonObject();
      for (Map.Entry<String, Integer> setting : settings.entrySet())
        set.addProperty(setting.getKey(), setting.getValue());
      JsonObject state = new JsonObject();
      state.add("set", set);
      states.add(state);
      packed.add(PACKERS.submit(packing(shapes.cells(look, looks.isEmpty()))));
      looks.put(settings, look);
      return look;
    }
  }

  private static Map<String, Integer> settings(Object... pairs) {
    Map<String, Integer> settings = new LinkedHashMap<>();
    settings.put("tier", 1);
    for (int i = 0; i < pairs.length; i += 2) settings.put(
      (String) pairs[i],
      (Integer) pairs[i + 1]
    );
    return settings;
  }

  @SuppressWarnings("unchecked")
  private static JsonObject hints(Preview preview) throws Exception {
    JsonObject hints = new JsonObject();
    if (!(preview instanceof GregTechPreview)) return hints;
    Map<Integer, String> texts = (Map<Integer, String>) field(
      GTGuiMultiblockHandler.class,
      "hintForDot"
    ).get(preview);
    for (Map.Entry<Integer, String> hint : new TreeMap<>(texts).entrySet())
      hints.addProperty(String.valueOf(hint.getKey()), hint.getValue());
    return hints;
  }

  /** The items whose tab lists this multiblock, with the tier NEI opens it at. */
  private static JsonArray componentItems(Multiblock multiblock, ConstructableData data)
    throws Exception {
    JsonArray items = new JsonArray();
    Map<?, ?> components = components(multiblock.handler.getClass());
    Map<?, ?> tiers = (Map<?, ?>) data.getItemTiers();
    Map<?, ?> channels = (Map<?, ?>) data.getItemChannels();
    Set<Long> listed = new HashSet<>();
    for (ItemStack stack : ItemList.items) {
      if (stack.hasTagCompound()) continue;
      long hash = BRUtil.hashStack(stack);
      Object found = components.get(hash);
      if (
        !(found instanceof Collection) ||
        !((Collection<?>) found).contains(multiblock.constructable) ||
        !listed.add(hash)
      ) continue;
      JsonArray item = new JsonArray();
      item.add(new com.google.gson.JsonPrimitive(BrowserNeiRegistryCapture.goodsId(stack)));
      Object tier = tiers.get(hash);
      if (tier != null) {
        item.add(new com.google.gson.JsonPrimitive((Integer) tier));
        Object names = channels.get(hash);
        // One name before BlockRenderer6343 1.4.25.
        if (names instanceof String) names = Collections.singleton(names);
        if (names != null) for (Object name : (Collection<?>) names)
          item.add(new com.google.gson.JsonPrimitive((String) name));
      }
      items.add(item);
    }
    return items;
  }

  static boolean onClientThread() {
    return Minecraft.getMinecraft().func_152345_ab();
  }

  static boolean isPowerOfTwo(int value) {
    return (value & (value - 1)) == 0;
  }

  private static final class Accepted {

    final JsonArray items;
    int uses;
    boolean varies;

    Accepted(JsonArray items) {
      this.items = items;
    }
  }

  private static final ExecutorService PACKERS = Executors.newFixedThreadPool(3, task -> {
    Thread thread = new Thread(task, "Multiblock packer");
    thread.setDaemon(true);
    return thread;
  });

  private static Callable<String> packing(byte[] cells) {
    return () -> {
      ByteArrayOutputStream bytes = new ByteArrayOutputStream();
      Deflater deflater = new Deflater(Deflater.BEST_SPEED);
      try (DeflaterOutputStream out = new DeflaterOutputStream(bytes, deflater)) {
        out.write(cells);
      } finally {
        deflater.end();
      }
      return Base64.getEncoder().encodeToString(bytes.toByteArray());
    };
  }

  /** The states of a block and of the 26 around it. */
  private static final class Neighborhood {

    private final int[] states;
    private final int hash;

    Neighborhood(int[] states) {
      this.states = states;
      this.hash = Arrays.hashCode(states);
    }

    Integer block() {
      return states[13];
    }

    @Override
    public boolean equals(Object other) {
      return other instanceof Neighborhood && Arrays.equals(states, ((Neighborhood) other).states);
    }

    @Override
    public int hashCode() {
      return hash;
    }
  }

  /** Reads neighborhoods from one built multiblock. */
  private static final class Neighborhoods {

    /** Larger ones are drawn block by block. */
    private static final long LARGEST = 1L << 25;
    private static final int TILE = -1;
    private static final Map<Block, Map<Integer, Integer>> STATES = new IdentityHashMap<>();
    private static int states;

    private final int[] grid;
    private final int left;
    private final int bottom;
    private final int back;
    private final int rows;
    private final int columns;

    private Neighborhoods(int[] grid, int left, int bottom, int back, int rows, int columns) {
      this.grid = grid;
      this.left = left;
      this.bottom = bottom;
      this.back = back;
      this.rows = rows;
      this.columns = columns;
    }

    static Neighborhoods of(TrackedDummyWorld world, long[] positions) {
      int[] low = { Integer.MAX_VALUE, Integer.MAX_VALUE, Integer.MAX_VALUE };
      int[] high = { Integer.MIN_VALUE, Integer.MIN_VALUE, Integer.MIN_VALUE };
      for (long position : positions)
        for (int axis = 0; axis < 3; axis++) {
          int at = coordinate(position, axis);
          low[axis] = Math.min(low[axis], at);
          high[axis] = Math.max(high[axis], at);
        }
      if (positions.length == 0) return null;
      long[] size = new long[3];
      for (int axis = 0; axis < 3; axis++) size[axis] = (long) high[axis] - low[axis] + 3;
      if (size[0] * size[1] * size[2] > LARGEST) return null;
      Neighborhoods result = new Neighborhoods(
        new int[(int) (size[0] * size[1] * size[2])],
        low[0] - 1,
        low[1] - 1,
        low[2] - 1,
        (int) size[1],
        (int) size[2]
      );
      for (long position : positions) {
        int x = coordinate(position, 0);
        int y = coordinate(position, 1);
        int z = coordinate(position, 2);
        result.grid[result.index(x, y, z)] =
          world.getTileEntity(x, y, z) != null
            ? TILE
            : STATES.computeIfAbsent(world.getBlock(x, y, z), ignored ->
                new HashMap<>()
              ).computeIfAbsent(world.getBlockMetadata(x, y, z), ignored -> ++states);
      }
      return result;
    }

    private static int coordinate(long position, int axis) {
      return axis == 0
        ? CoordinatePacker.unpackX(position)
        : axis == 1
          ? CoordinatePacker.unpackY(position)
          : CoordinatePacker.unpackZ(position);
    }

    private int index(int x, int y, int z) {
      return ((x - left) * rows + (y - bottom)) * columns + (z - back);
    }

    /** Null if a tile entity is part of it, because it can have a state of its own. */
    Neighborhood at(int x, int y, int z) {
      int[] around = new int[27];
      int next = 0;
      for (int dx = -1; dx <= 1; dx++) for (int dy = -1; dy <= 1; dy++) {
        int row = index(x + dx, y + dy, z - 1);
        for (int dz = 0; dz < 3; dz++) {
          int state = grid[row + dz];
          if (state == TILE) return null;
          around[next++] = state;
        }
      }
      return new Neighborhood(around);
    }
  }

  /** The different blocks, models and structure elements of one multiblock. */
  private final class Shapes {

    private final Preview preview;
    private final JsonArray blocks = new JsonArray();
    private final Map<String, Integer> blockNumbers = new HashMap<>();
    private final Map<Object, Integer> blocksByKind = new HashMap<>();
    private final JsonArray models = new JsonArray();
    private final Map<String, Integer> modelNumbers = new HashMap<>();
    private final JsonArray elements = new JsonArray();
    /** For each element the first equal one. Some multiblocks build theirs anew for every setting. */
    private final List<Integer> elementContents = new ArrayList<>();
    private final Map<String, Integer> firstElements = new HashMap<>();
    private final Map<IStructureElement<?>, Map<Integer, Integer>> elementNumbers =
      new IdentityHashMap<>();
    private final Map<Object, Accepted> candidates = new HashMap<>();
    private final Map<Neighborhood, Integer> modelsAround = new HashMap<>();
    /** See-through blocks whose faces next to their own kind are recorded. */
    private final Set<Object> measured = new HashSet<>();

    Shapes(Preview preview) {
      this.preview = preview;
    }

    /**
     * x, y, z, block, model, drawn quads (-1 if not looked at) and element of
     * every block, as 32-bit numbers. Adds block, model and element of each position to the look.
     * The drawn quads are recorded for the first setting, and for the first one in which a
     * see-through block touches its own kind.
     */
    @SuppressWarnings("unchecked")
    byte[] cells(Long2LongOpenHashMap look, boolean withDrawn) throws Exception {
      TrackedDummyWorld world = preview.world();
      long[] positions = world.blockMap.keySet().toLongArray();
      ByteBuffer cells = ByteBuffer.allocate(positions.length * 28).order(
        java.nio.ByteOrder.LITTLE_ENDIAN
      );
      Map<Long, Integer> dots =
        preview instanceof GregTechPreview
          ? (Map<Long, Integer>) field(GTGuiMultiblockHandler.class, "dotForPos").get(preview)
          : Collections.<Long, Integer>emptyMap();
      Neighborhoods neighborhoods = withDrawn ? null : Neighborhoods.of(world, positions);
      Set<Object> measuredNow = new HashSet<>();
      int done = 0;
      for (long position : positions) {
        if (++done % 4096 == 0) ExportProgress.tick();
        int x = CoordinatePacker.unpackX(position);
        int y = CoordinatePacker.unpackY(position);
        int z = CoordinatePacker.unpackZ(position);
        Block block = world.getBlock(x, y, z);
        cells.putInt(x).putInt(y).putInt(z);
        int model;
        int drawn = -1;
        Object joining = joining(world, block, x, y, z);
        if (joining != null) measuredNow.add(joining);
        if (withDrawn || joining != null) {
          List<int[]> full = look(world, block, x, y, z);
          model = modelNumber(full);
          drawn = drawnMask(full, quads(world, block, x, y, z, false));
        } else model = modelAt(world, block, x, y, z, neighborhoods);
        int kind = blockNumber(
          world,
          block,
          x,
          y,
          z,
          models.get(model).getAsJsonArray().size() == 0
        );
        cells.putInt(kind).putInt(model).putInt(drawn);
        Integer dot = dots.containsKey(position) ? dots.get(position) : null;
        int element = elementNumber(position, dot == null ? 0 : dot);
        cells.putInt(element);
        long accepted = element < 0 ? 0 : elementContents.get(element) + 1;
        look.put(position, ((long) kind << BLOCK) | ((long) model << MODEL) | accepted);
      }
      measured.addAll(measuredNow);
      return cells.array();
    }

    /** The kind of a see-through block that touches its own, unless it was recorded before. */
    private Object joining(TrackedDummyWorld world, Block block, int x, int y, int z) {
      if (block.isOpaqueCube()) return null;
      Object kind = kindAt(world, x, y, z);
      if (measured.contains(kind)) return null;
      for (ForgeDirection side : ForgeDirection.VALID_DIRECTIONS) {
        Object next = kindAt(world, x + side.offsetX, y + side.offsetY, z + side.offsetZ);
        if (kind.equals(next)) return kind;
      }
      return null;
    }

    /** Block, metadata and, as all machines share those, the machine. */
    private Object kindAt(TrackedDummyWorld world, int x, int y, int z) {
      TileEntity tile = world.getTileEntity(x, y, z);
      return Arrays.asList(
        world.getBlock(x, y, z),
        world.getBlockMetadata(x, y, z),
        tile instanceof IGregTechTileEntity ? ((IGregTechTileEntity) tile).getMetaTileID() : -1
      );
    }

    /**
     * The model of a block, which depends on the blocks around it. Some depend
     * on the position too, which the comparison with a second one tells.
     */
    private int modelAt(
      TrackedDummyWorld world,
      Block block,
      int x,
      int y,
      int z,
      Neighborhoods neighborhoods
    ) {
      Neighborhood around = neighborhoods == null ? null : neighborhoods.at(x, y, z);
      if (around == null) return modelNumber(look(world, block, x, y, z));
      int[] uses = modelUses.computeIfAbsent(around.block(), ignored -> new int[1]);
      if (uses[0] < 0) return modelNumber(look(world, block, x, y, z));
      Integer known = modelsAround.get(around);
      if (known != null && uses[0]++ >= COMPARED && uses[0] % COMPARED_LATER != 0) return known;
      int model = modelNumber(look(world, block, x, y, z));
      if (known == null) modelsAround.put(around, model);
      else if (known != model) {
        if (uses[0] > COMPARED) ExportProgress.problem(
          "models of " + Block.blockRegistry.getNameForObject(block),
          new IllegalStateException("They depend on more than the blocks around them")
        );
        uses[0] = -1;
      }
      return model;
    }

    private int blockNumber(
      TrackedDummyWorld world,
      Block block,
      int x,
      int y,
      int z,
      boolean invisible
    ) {
      int meta = world.getBlockMetadata(x, y, z);
      TileEntity tile = world.getTileEntity(x, y, z);
      IMetaTileEntity machine =
        tile instanceof IGregTechTileEntity
          ? ((IGregTechTileEntity) tile).getMetaTileEntity()
          : null;
      boolean controller =
        x == GuiMultiblockHandler.MB_PLACE_POS.x &&
        y == GuiMultiblockHandler.MB_PLACE_POS.y &&
        z == GuiMultiblockHandler.MB_PLACE_POS.z;
      // Other tile entities can drop something else at every position.
      Object kind =
        tile == null || machine != null
          ? Arrays.asList(
              block,
              meta,
              machine == null ? -1 : ((IGregTechTileEntity) tile).getMetaTileID(),
              controller
            )
          : null;
      Integer known = kind == null ? null : blocksByKind.get(kind);
      if (known != null) return known;

      JsonObject entry = new JsonObject();
      // NEI's own list, asked about a single block.
      GuiMultiblockHandler handler = preview.handler();
      blockrenderer6343.client.renderer.WorldSceneRenderer scene = scene(handler);
      long[] rendered = scene.renderedBlocks.toLongArray();
      scene.renderedBlocks.clear();
      scene.renderedBlocks.add(CoordinatePacker.pack(x, y, z));
      try {
        List<?> ingredients = BRUtil.getIngredients(scene);
        if (!ingredients.isEmpty()) {
          ItemStack ingredient = (ItemStack) ingredients.get(0);
          entry.addProperty("item", shown(ingredient));
          entry.addProperty("amount", ingredient.stackSize);
          entry.addProperty("name", ingredient.getDisplayName());
        }
      } finally {
        scene.renderedBlocks.clear();
        for (long position : rendered) scene.renderedBlocks.add(position);
      }
      entry.addProperty(
        "group",
        machine instanceof MTEMultiBlockBase || (controller && !(machine instanceof MTEHatch))
          ? "controller"
          : machine instanceof MTEHatch
            ? "hatch"
            : "block"
      );
      try {
        ItemStack picked = block.getPickBlock(
          new MovingObjectPosition(x, y, z, 0, Vec3.createVectorHelper(x, y, z)),
          world,
          x,
          y,
          z,
          minecraft.thePlayer
        );
        if (picked != null && picked.getItem() != null) {
          entry.addProperty("picked", shown(picked));
          entry.addProperty("pickedName", picked.getDisplayName());
        }
      } catch (Throwable error) {
        ExportProgress.problem("item of " + Block.blockRegistry.getNameForObject(block), error);
      }
      entry.addProperty("opaque", block.isOpaqueCube());
      entry.addProperty("block", String.valueOf(Block.blockRegistry.getNameForObject(block)));
      entry.addProperty("meta", meta);
      if (
        tile != null && TileEntityRendererDispatcher.instance.hasSpecialRenderer(tile)
      ) entry.addProperty("drawsNothingElse", invisible);
      String text = entry.toString();
      Integer number = blockNumbers.get(text);
      if (number == null) {
        number = blocks.size();
        blockNumbers.put(text, number);
        blocks.add(entry);
      }
      if (kind != null) blocksByKind.put(kind, number);
      return number;
    }

    private int modelNumber(List<int[]> quads) {
      StringBuilder key = new StringBuilder();
      for (int[] quad : quads) key.append(Arrays.toString(quad));
      Integer number = modelNumbers.get(key.toString());
      if (number != null) return number;
      number = models.size();
      modelNumbers.put(key.toString(), number);
      JsonArray model = new JsonArray();
      for (int[] quad : quads) {
        JsonArray values = new JsonArray();
        for (int value : quad) values.add(new com.google.gson.JsonPrimitive(value));
        model.add(values);
      }
      models.add(model);
      return number;
    }

    /** Which quads the game draws next to these neighbors, or -1 for more than it can say. */
    private int drawnMask(List<int[]> full, List<int[]> drawn) {
      if (full.size() > 31) return -1;
      int mask = 0;
      int next = 0;
      for (int i = 0; i < full.size() && next < drawn.size(); i++) if (
        Arrays.equals(full.get(i), drawn.get(next))
      ) {
        mask |= 1 << i;
        next++;
      }
      return next == drawn.size() ? mask : -1;
    }

    private int elementNumber(long position, int dot) {
      IStructureElement<?> element = preview.elementAt(position);
      if (element == null) return -1;
      Map<Integer, Integer> byDot = elementNumbers.computeIfAbsent(element, ignored ->
        new HashMap<>()
      );
      Integer number = byDot.get(dot);
      if (number != null) return number;
      number = elements.size();
      byDot.put(dot, number);
      JsonObject entry = new JsonObject();
      if (dot != 0) entry.addProperty("dot", dot);
      entry.add("candidates", accepted(element, position));
      elements.add(entry);
      firstElements.putIfAbsent(entry.toString(), number);
      elementContents.add(firstElements.get(entry.toString()));
      return number;
    }

    /** Elements that hold the same accept the same. */
    private JsonArray accepted(IStructureElement<?> element, long position) {
      Object content = ContentKey.of(element);
      Accepted known = candidates.get(content);
      if (known == null) candidates.put(
        content,
        (known = new Accepted(candidates(element, position)))
      );
      else if (known.varies || isPowerOfTwo(++known.uses)) {
        JsonArray now = candidates(element, position);
        if (!now.equals(known.items) && !known.varies) {
          known.varies = true;
          ExportProgress.problem(
            "candidates of " + element.getClass().getName(),
            new IllegalStateException("They depend on more than what the element holds")
          );
        }
        return now;
      }
      return known.items;
    }

    /** The slots a right click on the block opens. Each slot cycles through its items. */
    @SuppressWarnings({ "unchecked", "rawtypes" })
    private JsonArray candidates(IStructureElement<?> element, long position) {
      ExportProgress.tick();
      JsonArray result = new JsonArray();
      List<List<ItemStack>> slots;
      try {
        slots = (List<List<ItemStack>>) (List) BRUtil.scanCandidates(
          preview.context(),
          (IStructureElement) element,
          new ItemStack(com.gtnewhorizon.structurelib.StructureLibAPI.getDefaultHologramItem()),
          new com.gtnewhorizon.gtnhlib.blockpos.BlockPos(
            CoordinatePacker.unpackX(position),
            CoordinatePacker.unpackY(position),
            CoordinatePacker.unpackZ(position)
          )
        );
      } catch (Throwable error) {
        ExportProgress.problem("candidates of " + element.getClass().getName(), error);
        return result;
      }
      for (List<ItemStack> slot : slots) {
        JsonArray items = new JsonArray();
        for (ItemStack stack : slot) items.add(new com.google.gson.JsonPrimitive(shown(stack)));
        result.add(items);
      }
      return result;
    }

    void write(JsonObject target) {
      target.add("blocks", blocks);
      target.add("models", models);
      target.add("elements", elements);
    }
  }

  private static blockrenderer6343.client.renderer.WorldSceneRenderer scene(
    GuiMultiblockHandler handler
  ) {
    try {
      return (blockrenderer6343.client.renderer.WorldSceneRenderer) field(
        GuiMultiblockHandler.class,
        "renderer"
      ).get(handler);
    } catch (Exception error) {
      throw new IllegalStateException(error);
    }
  }

  /** Textures the preview lays over the block under the pointer and the selected one. */
  private JsonObject marks() {
    JsonObject marks = new JsonObject();
    marks.addProperty("hovered", sprites.of(Blocks.stained_glass.getIcon(0, 7)).number);
    marks.addProperty("selected", sprites.of(Blocks.stained_glass.getIcon(0, 14)).number);
    marks.addProperty("both", sprites.of(Blocks.glass.getIcon(0, 6)).number);
    return marks;
  }

  // Geometry -----------------------------------------------------------------

  /**
   * The quads of one block, relative to it. Each is a texture, whether a special renderer draws it,
   * and x, y, z, u, v and color for four corners, in 1/256 of a block or texture.
   */
  private List<int[]> look(TrackedDummyWorld world, Block block, int x, int y, int z) {
    List<int[]> quads = quads(world, block, x, y, z, true);
    TileEntity tile = quads.isEmpty() ? world.getTileEntity(x, y, z) : null;
    if (
      tile == null || !TileEntityRendererDispatcher.instance.hasSpecialRenderer(tile)
    ) return quads;
    try {
      List<int[]> special = new ArrayList<>();
      for (SpecialModels.Side side : SpecialModels.of(tile)) special.add(quad(side));
      return special;
    } catch (RuntimeException error) {
      // The block then counts as one that can't be seen, which stops the export.
      ExportProgress.problem("special model of " + tile.getClass().getName(), error);
    }
    return quads;
  }

  private int[] quad(SpecialModels.Side side) {
    Sprite sprite = sprites.bound(side);
    int[] values = new int[2 + 4 * 6];
    values[0] = sprite == null ? -1 : sprite.number;
    values[1] = 1;
    for (int i = 0; i < 4; i++) {
      int at = 2 + i * 6;
      float[] corner = side.corners[i];
      for (int axis = 0; axis < 3; axis++) values[at + axis] = Math.round(corner[axis] * 256);
      values[at + 3] = sprite == null ? 0 : sprite.u(corner[3]);
      values[at + 4] = sprite == null ? 0 : sprite.v(corner[4]);
      values[at + 5] = side.color;
    }
    return values;
  }

  /** What the game's block renderer draws. */
  private List<int[]> quads(
    TrackedDummyWorld world,
    Block block,
    int x,
    int y,
    int z,
    boolean allFaces
  ) {
    int ambientOcclusion = minecraft.gameSettings.ambientOcclusion;
    minecraft.gameSettings.ambientOcclusion = 0;
    CapturingTessellator capture = TessellatorManager.startCapturingAndGet();
    List<int[]> result = new ArrayList<>();
    try {
      Tessellator tessellator = TessellatorManager.get();
      tessellator.startDrawingQuads();
      tessellator.setBrightness(15728880);
      // As WorldSceneRenderer.renderBlocks does it.
      for (int pass = 0; pass < 2; pass++) {
        if (!block.canRenderInPass(pass)) continue;
        renderer.blockAccess = world;
        renderer.setRenderBounds(0, 0, 0, 1, 1, 1);
        renderer.renderAllFaces = allFaces;
        renderer.renderBlockByRenderType(block, x, y, z);
      }
    } finally {
      minecraft.gameSettings.ambientOcclusion = ambientOcclusion;
      for (Object quad : TessellatorManager.stopCapturingToPooledQuads())
        result.add(quad((ModelQuadView) quad, x, y, z));
      capture.clearQuads();
    }
    return result;
  }

  private int[] quad(ModelQuadView quad, int x, int y, int z) {
    float u = 0;
    float v = 0;
    for (int i = 0; i < 4; i++) {
      u += quad.getTexU(i) / 4;
      v += quad.getTexV(i) / 4;
    }
    Sprite sprite = sprites.at(u, v);
    int[] values = new int[2 + 4 * 6];
    values[0] = sprite == null ? -1 : sprite.number;
    values[1] = 0;
    for (int i = 0; i < 4; i++) {
      int at = 2 + i * 6;
      values[at] = Math.round((quad.getX(i) - x) * 256);
      values[at + 1] = Math.round((quad.getY(i) - y) * 256);
      values[at + 2] = Math.round((quad.getZ(i) - z) * 256);
      values[at + 3] = sprite == null ? 0 : sprite.u(quad.getTexU(i));
      values[at + 4] = sprite == null ? 0 : sprite.v(quad.getTexV(i));
      values[at + 5] = quad.getColor(i);
    }
    return values;
  }

  // Textures -----------------------------------------------------------------

  private static final class Sprite {

    final int number;
    /** Null for a texture of its own, which special renderers use. */
    final TextureAtlasSprite icon;
    final TextureFile file;

    Sprite(int number, TextureAtlasSprite icon, TextureFile file) {
      this.number = number;
      this.icon = icon;
      this.file = file;
    }

    int u(float value) {
      if (icon == null) return Math.round(value * file.across * 256);
      return Math.round(((value - icon.getMinU()) / (icon.getMaxU() - icon.getMinU())) * 256);
    }

    int v(float value) {
      if (icon == null) return Math.round(value * file.down * 256);
      return Math.round(((value - icon.getMinV()) / (icon.getMaxV() - icon.getMinV())) * 256);
    }
  }

  /** A texture outside the block textures, with empty space that makes it a square. */
  private static final class TextureFile {

    final ResourceLocation name;
    final BufferedImage square;
    /** The parts of the square that the texture fills. */
    final float across;
    final float down;

    TextureFile(ResourceLocation name) throws IOException {
      this.name = name;
      BufferedImage image;
      try (
        InputStream in = Minecraft.getMinecraft()
          .getResourceManager()
          .getResource(name)
          .getInputStream()
      ) {
        image = ImageIO.read(in);
      }
      int size = Math.max(image.getWidth(), image.getHeight());
      square = new BufferedImage(size, size, BufferedImage.TYPE_INT_ARGB);
      for (int y = 0; y < image.getHeight(); y++) for (
        int x = 0;
        x < image.getWidth();
        x++
      ) square.setRGB(x, y, image.getRGB(x, y));
      across = image.getWidth() / (float) size;
      down = image.getHeight() / (float) size;
    }
  }

  /** Finds the block texture behind a texture coordinate and saves the ones in use. */
  private final class Sprites {

    private static final int CELL = 16;
    private final int texture;
    private final int width;
    private final int height;
    private final int columns;
    private final TextureAtlasSprite[] cells;
    /** By block texture, or by the name of another one. */
    private final Map<Object, Sprite> used = new LinkedHashMap<>();

    Sprites() {
      TextureMap map = (TextureMap) minecraft
        .getTextureManager()
        .getTexture(TextureMap.locationBlocksTexture);
      texture = map.getGlTextureId();
      GL11.glBindTexture(GL11.GL_TEXTURE_2D, texture);
      width = GL11.glGetTexLevelParameteri(GL11.GL_TEXTURE_2D, 0, GL11.GL_TEXTURE_WIDTH);
      height = GL11.glGetTexLevelParameteri(GL11.GL_TEXTURE_2D, 0, GL11.GL_TEXTURE_HEIGHT);
      columns = width / CELL;
      cells = new TextureAtlasSprite[columns * (height / CELL)];
      Map<?, ?> uploaded = ReflectionHelper.getPrivateValue(
        TextureMap.class,
        map,
        "mapUploadedSprites",
        "field_94252_e"
      );
      for (Object value : uploaded.values()) {
        TextureAtlasSprite icon = (TextureAtlasSprite) value;
        int left = Math.round(icon.getMinU() * width) / CELL;
        int top = Math.round(icon.getMinV() * height) / CELL;
        int right = (Math.round(icon.getMaxU() * width) - 1) / CELL;
        int bottom = (Math.round(icon.getMaxV() * height) - 1) / CELL;
        for (int row = top; row <= bottom; row++) for (
          int column = left;
          column <= right;
          column++
        ) cells[row * columns + column] = icon;
      }
    }

    Sprite at(float u, float v) {
      int column = (int) (u * width) / CELL;
      int row = (int) (v * height) / CELL;
      int cell = row * columns + column;
      if (u < 0 || v < 0 || column >= columns || cell >= cells.length) return null;
      TextureAtlasSprite icon = cells[cell];
      return icon == null ? null : of(icon);
    }

    Sprite of(IIcon icon) {
      return used.computeIfAbsent(icon, sprite ->
        new Sprite(used.size(), (TextureAtlasSprite) sprite, null)
      );
    }

    /** The texture that a special renderer had bound for a side. */
    Sprite bound(SpecialModels.Side side) {
      if (side.texture == texture) {
        float u = 0;
        float v = 0;
        for (float[] corner : side.corners) {
          u += corner[3] / 4;
          v += corner[4] / 4;
        }
        return at(u, v);
      }
      Map<?, ?> loaded = ReflectionHelper.getPrivateValue(
        TextureManager.class,
        minecraft.getTextureManager(),
        "mapTextureObjects",
        "field_110585_a"
      );
      for (Map.Entry<?, ?> entry : loaded.entrySet()) {
        ITextureObject object = (ITextureObject) entry.getValue();
        if (!(object instanceof SimpleTexture) || object.getGlTextureId() != side.texture) continue;
        Sprite known = used.get(entry.getKey());
        if (known != null) return known;
        ResourceLocation name = (ResourceLocation) entry.getKey();
        try {
          known = new Sprite(used.size(), null, new TextureFile(name));
        } catch (IOException error) {
          throw new IllegalStateException("The texture " + name + " can't be read", error);
        }
        used.put(name, known);
        return known;
      }
      return null;
    }

    void write(File target) throws Exception {
      target.mkdirs();
      JsonArray list = new JsonArray();
      int buffer = OpenGlHelper.func_153165_e();
      OpenGlHelper.func_153171_g(OpenGlHelper.field_153198_e, buffer);
      OpenGlHelper.func_153188_a(
        OpenGlHelper.field_153198_e,
        OpenGlHelper.field_153200_g,
        GL11.GL_TEXTURE_2D,
        texture,
        0
      );
      try {
        for (Sprite sprite : used.values()) {
          TextureAtlasSprite icon = sprite.icon;
          JsonObject entry = new JsonObject();
          list.add(entry);
          if (icon == null) {
            BufferedImage square = sprite.file.square;
            entry.addProperty("name", sprite.file.name.toString());
            save(target, entry, sprite, square, square.getHeight());
            continue;
          }
          entry.addProperty("name", icon.getIconName());
          int columns = icon.getIconWidth();
          int rows = icon.getIconHeight();
          AnimationMetadataSection animation = ReflectionHelper.getPrivateValue(
            TextureAtlasSprite.class,
            icon,
            "animationMetadata",
            "field_110982_k"
          );
          BufferedImage image;
          if (animation != null && icon.getFrameCount() > 1) {
            int frames = icon.getFrameCount();
            image = new BufferedImage(columns, rows * frames, BufferedImage.TYPE_INT_ARGB);
            for (int frame = 0; frame < frames; frame++) {
              int[][] levels = icon.getFrameTextureData(frame);
              if (levels == null || levels[0] == null) {
                ExportProgress.problem(
                  "texture " + icon.getIconName(),
                  new IllegalStateException("Frame " + frame + " is missing")
                );
                continue;
              }
              image.setRGB(0, frame * rows, columns, rows, levels[0], 0, columns);
            }
            JsonArray order = new JsonArray();
            int steps = animation.getFrameCount();
            for (int step = 0; step < Math.max(steps, steps == 0 ? frames : 0); step++) {
              JsonArray pair = new JsonArray();
              pair.add(
                new com.google.gson.JsonPrimitive(steps == 0 ? step : animation.getFrameIndex(step))
              );
              pair.add(
                new com.google.gson.JsonPrimitive(
                  steps == 0 ? animation.getFrameTime() : animation.getFrameTimeSingle(step)
                )
              );
              order.add(pair);
            }
            entry.addProperty("frames", frames);
            entry.add("animation", order);
          } else image = stored(icon, columns, rows);
          save(target, entry, sprite, image, rows);
        }
      } finally {
        minecraft.getFramebuffer().bindFramebuffer(true);
        OpenGlHelper.func_153174_h(buffer);
      }
      BrowserMultiblockCapture.this.write("sprites.json", list);
    }

    private void save(File target, JsonObject entry, Sprite sprite, BufferedImage image, int height)
      throws IOException {
      String file = String.format("%04d.png", sprite.number);
      ImageIO.write(image, "png", new File(target, file));
      entry.addProperty("file", file);
      entry.addProperty("width", image.getWidth());
      entry.addProperty("height", height);
    }

    private BufferedImage stored(TextureAtlasSprite icon, int columns, int rows) {
      ByteBuffer pixels = BufferUtils.createByteBuffer(columns * rows * 4);
      GL11.glPixelStorei(GL11.GL_PACK_ALIGNMENT, 1);
      GL11.glReadPixels(
        Math.round(icon.getMinU() * width),
        Math.round(icon.getMinV() * height),
        columns,
        rows,
        GL11.GL_RGBA,
        GL11.GL_UNSIGNED_BYTE,
        pixels
      );
      BufferedImage image = new BufferedImage(columns, rows, BufferedImage.TYPE_INT_ARGB);
      for (int y = 0; y < rows; y++) for (int x = 0; x < columns; x++) {
        int i = (y * columns + x) * 4;
        image.setRGB(
          x,
          y,
          ((pixels.get(i + 3) & 255) << 24) |
            ((pixels.get(i) & 255) << 16) |
            ((pixels.get(i + 1) & 255) << 8) |
            (pixels.get(i + 2) & 255)
        );
      }
      return image;
    }
  }

  // Pictures of the game's own tab -------------------------------------------

  private void picture(Multiblock multiblock) {
    try {
      if (pictureTicks++ == 0) {
        if (window == null) {
          window = new int[] {
            minecraft.displayWidth,
            minecraft.displayHeight,
            minecraft.gameSettings.guiScale,
          };
          resize(PICTURE_WIDTH, PICTURE_HEIGHT, 2);
        }
        shown = openTab(multiblock);
      } else if (pictureTicks == PICTURE_TICKS) {
        save(multiblock, "");
        if (multiblock.gregtech()) field(GTGuiMultiblockHandler.class, "highlightHatch").set(
          previewOf(shown),
          true
        );
      } else if (pictureTicks == 2 * PICTURE_TICKS) {
        if (multiblock.gregtech()) save(multiblock, "-hatches");
        nextPicture();
      }
    } catch (Throwable error) {
      ExportProgress.problem("picture of " + multiblock, error);
      nextPicture();
    }
  }

  private void nextPicture() {
    pictures.poll();
    pictureTicks = 0;
    minecraft.displayGuiScreen(null);
  }

  private static Object previewOf(MultiblockHandler handler) throws Exception {
    return field(MultiblockHandler.class, "guiHandler").get(handler);
  }

  /** Opens the controller's recipes on the tab of its structure. */
  private MultiblockHandler openTab(Multiblock multiblock) throws Exception {
    Class<?> type = Class.forName("codechicken.nei.recipe.GuiCraftingRecipe");
    minecraft.displayGuiScreen(
      new net.minecraft.client.gui.inventory.GuiInventory(minecraft.thePlayer)
    );
    GuiScreen window = (GuiScreen) type
      .getMethod("createRecipeGui", String.class, boolean.class, Object[].class)
      .invoke(null, "item", true, new Object[] { multiblock.controller.copy() });
    List<?> tabs = (List<?>) window.getClass().getField("currenthandlers").get(window);
    for (int i = 0; i < tabs.size(); i++) {
      if (tabs.get(i).getClass() != multiblock.handler.getClass()) continue;
      Method select = method(window.getClass(), "setRecipePage", int.class);
      select.invoke(window, i);
      return (MultiblockHandler) tabs.get(i);
    }
    throw new IllegalStateException("The controller has no Multiblock Structure tab");
  }

  private void resize(int width, int height, int scale) throws Exception {
    minecraft.gameSettings.guiScale = scale;
    Method resize;
    try {
      resize = method(Minecraft.class, "resize", int.class, int.class);
    } catch (NoSuchMethodException obfuscated) {
      resize = method(Minecraft.class, "func_71370_a", int.class, int.class);
    }
    resize.invoke(minecraft, width, height);
  }

  private void save(Multiblock multiblock, String suffix) throws Exception {
    int width = minecraft.displayWidth;
    int height = minecraft.displayHeight;
    ByteBuffer pixels = BufferUtils.createByteBuffer(width * height * 4);
    minecraft.getFramebuffer().bindFramebuffer(true);
    GL11.glPixelStorei(GL11.GL_PACK_ALIGNMENT, 1);
    GL11.glReadPixels(0, 0, width, height, GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, pixels);
    BufferedImage image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
    for (int y = 0; y < height; y++) for (int x = 0; x < width; x++) {
      int i = ((height - 1 - y) * width + x) * 4;
      image.setRGB(
        x,
        y,
        ((pixels.get(i) & 255) << 16) | ((pixels.get(i + 1) & 255) << 8) | (pixels.get(i + 2) & 255)
      );
    }
    File target = new File(directory, "pictures");
    target.mkdirs();
    ImageIO.write(
      image,
      "png",
      new File(target, multiblock.id.replaceAll("[^A-Za-z0-9]+", "-") + suffix + ".png")
    );
  }

  // Helpers ------------------------------------------------------------------

  private void write(String name, com.google.gson.JsonElement value) throws Exception {
    Files.write(
      new File(directory, name).toPath(),
      new GsonBuilder()
        .disableHtmlEscaping()
        .create()
        .toJson(value)
        .getBytes(StandardCharsets.UTF_8)
    );
  }

  private static Method sliderSetter() {
    try {
      return method(
        GuiMultiblockHandler.class,
        "setChannelTier",
        String.class,
        int.class,
        boolean.class
      );
    } catch (NoSuchMethodException error) {
      throw new IllegalStateException(error);
    }
  }

  private static Field field(Class<?> type, String name) throws NoSuchFieldException {
    Field field = type.getDeclaredField(name);
    field.setAccessible(true);
    return field;
  }

  private static Method method(Class<?> type, String name, Class<?>... parameters)
    throws NoSuchMethodException {
    for (Class<?> owner = type; owner != null; owner = owner.getSuperclass()) try {
      Method method = owner.getDeclaredMethod(name, parameters);
      method.setAccessible(true);
      return method;
    } catch (NoSuchMethodException inherited) {
      // Look in the class above.
    }
    throw new NoSuchMethodException(type.getName() + "." + name);
  }
}
