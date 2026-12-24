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
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.File;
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
import java.util.Set;
import java.util.TreeMap;
import java.util.zip.Deflater;
import java.util.zip.DeflaterOutputStream;
import javax.imageio.ImageIO;
import net.minecraft.block.Block;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiScreen;
import net.minecraft.client.renderer.OpenGlHelper;
import net.minecraft.client.renderer.RenderBlocks;
import net.minecraft.client.renderer.Tessellator;
import net.minecraft.client.renderer.texture.TextureAtlasSprite;
import net.minecraft.client.renderer.texture.TextureMap;
import net.minecraft.client.renderer.tileentity.TileEntityRendererDispatcher;
import net.minecraft.client.resources.data.AnimationMetadataSection;
import net.minecraft.init.Blocks;
import net.minecraft.item.ItemStack;
import net.minecraft.tileentity.TileEntity;
import net.minecraft.util.IIcon;
import net.minecraft.util.MovingObjectPosition;
import net.minecraft.util.Vec3;
import net.minecraftforge.common.MinecraftForge;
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
  /** Display names of the controllers to capture, separated by "|". Everything without it. */
  private static final String NAMES = "nesql.multiblocks.names";
  private static final String INSTRUMENT = "blockrenderer6343";
  /** Sliders without an upper limit stop here. */
  private static final int MAX_VALUE = 64;
  private static final long UNLINKED = Long.MIN_VALUE;
  private static final int PICTURE_WIDTH = 1000;
  private static final int PICTURE_HEIGHT = 1100;
  /** Frames NEI gets to lay out and draw its window. */
  private static final int PICTURE_TICKS = 12;
  private static final int SCAN_TIMEOUT_TICKS = 6_000;

  private static BrowserMultiblockCapture instance;

  static boolean enabled() {
    return System.getProperty(DIRECTORY) != null;
  }

  /** Does one piece of work per client tick. True once everything is written. */
  static boolean tick() throws Exception {
    if (instance == null) instance = new BrowserMultiblockCapture(
      new File(System.getProperty(DIRECTORY))
    );
    ExportProgress.tick();
    return instance.work();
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
      for (Map.Entry<String, Integer> setting : settings.entrySet())
        if (!setting.getKey().equals("tier")) setChannelTier(
          setting.getKey(),
          setting.getValue(),
          false
        );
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
      for (Map.Entry<String, Integer> setting : settings.entrySet())
        if (!setting.getKey().equals("tier")) setChannelTier(
          setting.getKey(),
          setting.getValue(),
          false
        );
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

    Multiblock(MultiblockHandler handler, IConstructable constructable) {
      this.handler = handler;
      this.constructable = constructable;
      this.controller = handler.getConstructableStack(constructable);
      this.name = controller.getDisplayName();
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
  private final Set<String> names;
  private final Sprites sprites;
  private final RenderBlocks renderer = new RenderBlocks();
  private final Map<ItemStack, Integer> itemOrder = new IdentityHashMap<>();
  private final List<Multiblock> selected = new ArrayList<>();
  private final Deque<Multiblock> waiting = new ArrayDeque<>();
  private final Deque<Multiblock> pictures = new ArrayDeque<>();
  private final Deque<Multiblock> survey = new ArrayDeque<>();
  private final JsonArray index = new JsonArray();
  private final JsonArray surveyed = new JsonArray();
  private Preview current;
  private int scanTicks;
  private boolean listed;
  private boolean finished;
  private int pictureTicks;
  private MultiblockHandler shown;

  private BrowserMultiblockCapture(File directory) throws Exception {
    this.directory = directory;
    directory.mkdirs();
    String list = System.getProperty(NAMES, "");
    this.names = list.isEmpty() ? null : new HashSet<>(Arrays.asList(list.split("\\|")));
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
      if (!scansFinished()) {
        if (++scanTicks > SCAN_TIMEOUT_TICKS) throw new IllegalStateException(
          "The multiblock preview did not finish scanning"
        );
        return false;
      }
      list();
      listed = true;
      return false;
    }
    if (!waiting.isEmpty()) {
      Multiblock multiblock = waiting.poll();
      ExportProgress.step("multiblock " + multiblock.name);
      try {
        capture(multiblock);
      } catch (Throwable error) {
        ExportProgress.problem("multiblock " + multiblock.name, error);
      } finally {
        current = null;
      }
      return false;
    }
    if (!finished) {
      finished = true;
      if (index.size() < selected.size()) throw new IllegalStateException(
        "Recorded " + index.size() + " of " + selected.size() + " multiblocks"
      );
      ExportProgress.step("multiblock-textures");
      write("marks.json", marks());
      sprites.write(new File(directory, "sprites"));
      write("index.json", index);
      ExportProgress.step("multiblock-pictures");
      return false;
    }
    if (!pictures.isEmpty()) {
      picture(pictures.peek());
      return false;
    }
    if (!survey.isEmpty()) {
      if (surveyed.size() == 0) ExportProgress.step("multiblock-survey");
      Multiblock multiblock = survey.poll();
      try {
        surveyed.add(measure(multiblock));
      } catch (Throwable error) {
        ExportProgress.problem("multiblock survey " + multiblock.name, error);
      } finally {
        current = null;
      }
      if (survey.isEmpty()) write("survey.json", surveyed);
      return false;
    }
    return true;
  }

  private static boolean scansFinished() throws Exception {
    // Loading the handlers starts their scans.
    new GTNEIMultiblockHandler();
    new StructureCompatNEIHandler();
    return (
      components(GTNEIMultiblockHandler.class) != null &&
      components(StructureCompatNEIHandler.class) != null
    );
  }

  /** Which multiblocks each item opens, by the preview's own item hash. */
  private static Map<?, ?> components(Class<?> handler) throws Exception {
    return (Map<?, ?>) field(handler, "multiBlockComponents").get(null);
  }

  private void list() throws Exception {
    for (ItemStack stack : ItemList.items) itemOrder.put(stack, itemOrder.size());
    List<Multiblock> all = new ArrayList<>();
    MultiblockHandler gregtech = new GTNEIMultiblockHandler();
    for (Object constructable : GTNEIMultiblockHandler.multiblocksList)
      all.add(new Multiblock(gregtech, (IConstructable) constructable));
    MultiblockHandler compat = new StructureCompatNEIHandler();
    List<Multiblock> others = new ArrayList<>();
    for (IConstructable constructable : (IConstructable[]) field(
      StructureCompatNEIHandler.class,
      "allMultiblocks"
    ).get(null))
      others.add(new Multiblock(compat, constructable));
    others.sort(Comparator.comparing(multiblock -> multiblock.name));
    all.addAll(others);
    Set<String> missing = names == null ? new HashSet<>() : new HashSet<>(names);
    for (Multiblock multiblock : all) {
      missing.remove(multiblock.name);
      if (names == null || names.contains(multiblock.name)) selected.add(multiblock);
    }
    if (!missing.isEmpty()) ExportProgress.problem(
      "multiblock names",
      new IllegalArgumentException("No multiblock is called " + String.join(", ", missing))
    );
    waiting.addAll(selected);
    if (names != null) {
      pictures.addAll(selected);
      survey.addAll(all);
    }
  }

  private static Preview open(Multiblock multiblock) {
    Preview preview = multiblock.gregtech() ? new GregTechPreview() : new CompatPreview();
    preview.handler().setOnCandidateChanged(ignored -> {});
    preview.handler().setOnIngredientChanged(ignored -> {});
    return preview;
  }

  // Capture ------------------------------------------------------------------

  private void capture(Multiblock multiblock) throws Exception {
    long started = System.nanoTime();
    ConstructableData data = multiblock.data();
    Preview preview = open(multiblock);
    current = preview;
    preview.handler().loadMultiblock(multiblock.constructable, multiblock.controller, data);

    Shapes shapes = new Shapes(preview);
    Map<String, Integer> limits = new LinkedHashMap<>();
    limits.put("tier", Math.min(MAX_VALUE, Math.max(1, data.getMaxTotalTier())));
    JsonArray controls = new JsonArray();
    controls.add(control("tier", 1, data.getMaxTotalTier(), false));
    for (Object entry : ((Map<?, ?>) data.getChannelMaxTierMap()).entrySet()) {
      String channel = (String) ((Map.Entry<?, ?>) entry).getKey();
      int maximum = (Integer) ((Map.Entry<?, ?>) entry).getValue();
      Object definition = ((Map<?, ?>) data.getChannelDefinitions()).get(channel);
      int minimum =
        definition == null
          ? 0
          : Math.max(
              1,
              (
                (com.gtnewhorizon.structurelib.structure.IChannelDefinition) definition
              ).getMinimumValue()
            );
      controls.add(control(channel, minimum, maximum, definition != null));
      limits.put(channel, Math.min(MAX_VALUE, maximum));
    }

    JsonArray states = new States(preview, shapes, limits).record();

    JsonObject result = new JsonObject();
    result.addProperty("name", multiblock.name);
    result.addProperty("handler", multiblock.handler.getClass().getName());
    result.addProperty("class", multiblock.constructable.getClass().getName());
    result.addProperty("controller", BrowserNeiRegistryCapture.goodsId(multiblock.controller));
    result.add("controls", controls);
    result.add("hints", hints(preview));
    result.add("components", componentItems(multiblock, data));
    shapes.write(result);
    result.add("states", states);
    String file = String.format("%03d.json", index.size());
    write(file, result);
    JsonObject entry = new JsonObject();
    entry.addProperty("name", multiblock.name);
    entry.addProperty("file", file);
    entry.addProperty("milliseconds", (System.nanoTime() - started) / 1_000_000);
    index.add(entry);
  }

  private static JsonObject control(String key, int minimum, int maximum, boolean canBeUnset) {
    JsonObject control = new JsonObject();
    control.addProperty("key", key);
    control.addProperty("min", minimum);
    control.addProperty("max", Math.min(MAX_VALUE, maximum));
    control.addProperty("defined", canBeUnset);
    if (maximum > MAX_VALUE) control.addProperty("cut", maximum);
    return control;
  }

  /**
   * The settings to record. Each slider mostly changes blocks of its own, so
   * every value alone tells what it does. Some sliders also change the shape,
   * which moves the blocks of the others: those are recorded together.
   */
  private static final class States {

    private final Preview preview;
    private final Shapes shapes;
    private final Map<String, Integer> limits;
    private final Map<Map<String, Integer>, Map<Long, Long>> looks = new LinkedHashMap<>();
    private final Map<String, Set<Long>> changed = new HashMap<>();
    private final JsonArray states = new JsonArray();

    States(Preview preview, Shapes shapes, Map<String, Integer> limits) {
      this.preview = preview;
      this.shapes = shapes;
      this.limits = limits;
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
      // Three and more sliders at once, for the packer to check its result with.
      for (int part = 1; part <= 3; part++) {
        Map<String, Integer> all = settings();
        for (Map.Entry<String, Integer> limit : limits.entrySet())
          all.put(limit.getKey(), Math.max(1, (limit.getValue() * part) / 3));
        look(all);
      }
      return states;
    }

    private static int first(String key) {
      return key.equals("tier") ? 2 : 1;
    }

    private void pair(String shape, int value, String key) throws Exception {
      int maximum = limits.get(key);
      if (independent(shape, value, key, 1) && independent(shape, value, key, maximum)) return;
      for (int other = first(key); other <= maximum; other++) look(
        settings(shape, value, key, other)
      );
    }

    /** Whether both sliders together do what each of them does alone. */
    private boolean independent(String shape, int value, String key, int other) throws Exception {
      Map<Long, Long> alone = look(settings(key, other));
      Map<Long, Long> expected = new HashMap<>(look(settings(shape, value)));
      for (Long position : changed(key)) {
        Long look = alone.get(position);
        if (look == null) expected.remove(position);
        else expected.put(position, look);
      }
      return expected.equals(look(settings(shape, value, key, other)));
    }

    /** The positions that any value of a slider changes. */
    private Set<Long> changed(String key) throws Exception {
      Set<Long> positions = changed.get(key);
      if (positions != null) return positions;
      Map<Long, Long> base = look(settings());
      positions = new HashSet<>();
      for (int value = first(key); value <= limits.get(key); value++) {
        Map<Long, Long> alone = look(settings(key, value));
        for (Long position : base.keySet())
          if (!base.get(position).equals(alone.get(position))) positions.add(position);
        for (Long position : alone.keySet())
          if (!base.containsKey(position)) positions.add(position);
      }
      changed.put(key, positions);
      return positions;
    }

    private Map<Long, Long> look(Map<String, Integer> settings) throws Exception {
      Map<Long, Long> look = looks.get(settings);
      if (look != null) return look;
      ExportProgress.tick();
      preview.show(settings);
      look = new HashMap<>();
      JsonObject set = new JsonObject();
      for (Map.Entry<String, Integer> setting : settings.entrySet())
        set.addProperty(setting.getKey(), setting.getValue());
      JsonObject state = new JsonObject();
      state.add("set", set);
      state.addProperty("cells", shapes.cells(look, looks.isEmpty()));
      states.add(state);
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
        if (names != null) for (Object name : (Collection<?>) names)
          item.add(new com.google.gson.JsonPrimitive((String) name));
      }
      items.add(item);
    }
    return items;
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
    private final Map<IStructureElement<?>, Map<Integer, Integer>> elementNumbers =
      new IdentityHashMap<>();
    private final Map<IStructureElement<?>, JsonArray> candidates = new IdentityHashMap<>();

    Shapes(Preview preview) {
      this.preview = preview;
    }

    /**
     * x, y, z, block, model, drawn quads (-1 if not looked at) and element of
     * every block, as 32-bit numbers. Adds block and model of each position to the look.
     */
    @SuppressWarnings("unchecked")
    String cells(Map<Long, Long> look, boolean withDrawn) throws Exception {
      TrackedDummyWorld world = preview.world();
      List<Long> positions = new ArrayList<>(
        (Collection<Long>) (Collection<?>) world.blockMap.keySet()
      );
      int count = positions.size();
      ByteBuffer cells = ByteBuffer.allocate(count * 28).order(java.nio.ByteOrder.LITTLE_ENDIAN);
      Map<Long, Integer> dots =
        preview instanceof GregTechPreview
          ? (Map<Long, Integer>) field(GTGuiMultiblockHandler.class, "dotForPos").get(preview)
          : Collections.<Long, Integer>emptyMap();
      int done = 0;
      for (long position : positions) {
        if (++done % 4096 == 0) ExportProgress.tick();
        int x = CoordinatePacker.unpackX(position);
        int y = CoordinatePacker.unpackY(position);
        int z = CoordinatePacker.unpackZ(position);
        Block block = world.getBlock(x, y, z);
        List<int[]> full = quads(world, block, x, y, z, true);
        cells.putInt(x).putInt(y).putInt(z);
        int kind = blockNumber(world, block, x, y, z, full.isEmpty());
        int model = modelNumber(full);
        look.put(position, ((long) kind << 32) | model);
        cells.putInt(kind).putInt(model);
        cells.putInt(withDrawn ? drawnMask(full, quads(world, block, x, y, z, false)) : -1);
        Integer dot = dots.containsKey(position) ? dots.get(position) : null;
        cells.putInt(elementNumber(position, dot == null ? 0 : dot));
      }
      ByteArrayOutputStream bytes = new ByteArrayOutputStream();
      try (
        DeflaterOutputStream out = new DeflaterOutputStream(
          bytes,
          new Deflater(Deflater.BEST_SPEED)
        )
      ) {
        out.write(cells.array());
      }
      return Base64.getEncoder().encodeToString(bytes.toByteArray());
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
          entry.addProperty("item", BrowserNeiRegistryCapture.goodsId(ingredient));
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
          entry.addProperty("picked", BrowserNeiRegistryCapture.goodsId(picked));
          entry.addProperty("pickedName", picked.getDisplayName());
        }
      } catch (Throwable error) {
        entry.addProperty("pickError", error.toString());
      }
      entry.addProperty("opaque", block.isOpaqueCube());
      entry.addProperty("block", String.valueOf(Block.blockRegistry.getNameForObject(block)));
      entry.addProperty("meta", meta);
      if (tile != null && TileEntityRendererDispatcher.instance.hasSpecialRenderer(tile)) {
        entry.addProperty(
          "specialRenderer",
          TileEntityRendererDispatcher.instance.getSpecialRenderer(tile).getClass().getName()
        );
        entry.addProperty("drawsNothingElse", invisible);
      }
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
      JsonArray accepted = candidates.get(element);
      if (accepted == null) {
        accepted = candidates(element, position);
        candidates.put(element, accepted);
      }
      entry.add("candidates", accepted);
      elements.add(entry);
      return number;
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
      Comparator<ItemStack> order = Comparator.comparingInt(stack ->
        itemOrder.getOrDefault(stack, Integer.MAX_VALUE)
      );
      List<List<ItemStack>> sorted = new ArrayList<>();
      for (List<ItemStack> slot : slots) {
        List<ItemStack> items = new ArrayList<>(slot);
        items.sort(order);
        sorted.add(items);
      }
      sorted.sort((left, right) -> order.compare(left.get(0), right.get(0)));
      for (List<ItemStack> slot : sorted) {
        JsonArray items = new JsonArray();
        for (ItemStack stack : slot)
          items.add(new com.google.gson.JsonPrimitive(BrowserNeiRegistryCapture.goodsId(stack)));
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
   * The quads the game draws for one block, relative to it. Each is a texture,
   * a tint, and x, y, z, u, v for four corners, in 1/256 of a block or texture.
   */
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
    final TextureAtlasSprite icon;

    Sprite(int number, TextureAtlasSprite icon) {
      this.number = number;
      this.icon = icon;
    }

    int u(float value) {
      return Math.round(((value - icon.getMinU()) / (icon.getMaxU() - icon.getMinU())) * 256);
    }

    int v(float value) {
      return Math.round(((value - icon.getMinV()) / (icon.getMaxV() - icon.getMinV())) * 256);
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
    private final Map<TextureAtlasSprite, Sprite> used = new LinkedHashMap<>();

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
      return used.computeIfAbsent((TextureAtlasSprite) icon, sprite ->
        new Sprite(used.size(), sprite)
      );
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
              if (levels == null || levels[0] == null) continue;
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
          String file = String.format("%04d.png", sprite.number);
          ImageIO.write(image, "png", new File(target, file));
          entry.addProperty("file", file);
          entry.addProperty("width", columns);
          entry.addProperty("height", rows);
          list.add(entry);
        }
      } finally {
        minecraft.getFramebuffer().bindFramebuffer(true);
        OpenGlHelper.func_153174_h(buffer);
      }
      BrowserMultiblockCapture.this.write("sprites.json", list);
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
        resize(PICTURE_WIDTH, PICTURE_HEIGHT);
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
      ExportProgress.problem("picture of " + multiblock.name, error);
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

  private void resize(int width, int height) throws Exception {
    if (minecraft.displayWidth == width && minecraft.displayHeight == height) return;
    minecraft.gameSettings.guiScale = 2;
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
      new File(target, multiblock.name.replaceAll("[^A-Za-z0-9]+", "-") + suffix + ".png")
    );
  }

  // Sizes of every multiblock --------------------------------------------------

  /** How big a multiblock is, to estimate what all of them would take. */
  private JsonObject measure(Multiblock multiblock) throws Exception {
    long started = System.nanoTime();
    ConstructableData data = multiblock.data();
    Preview preview = open(multiblock);
    current = preview;
    preview.handler().loadMultiblock(multiblock.constructable, multiblock.controller, data);
    TrackedDummyWorld world = preview.world();
    Set<Object> kinds = new HashSet<>();
    for (Object key : world.blockMap.keySet()) {
      long position = (Long) key;
      int x = CoordinatePacker.unpackX(position);
      int y = CoordinatePacker.unpackY(position);
      int z = CoordinatePacker.unpackZ(position);
      kinds.add(Arrays.asList(world.getBlock(x, y, z), world.getBlockMetadata(x, y, z)));
    }
    JsonObject entry = new JsonObject();
    entry.addProperty("name", multiblock.name);
    entry.addProperty("handler", multiblock.handler.getClass().getName());
    entry.addProperty("controller", BrowserNeiRegistryCapture.goodsId(multiblock.controller));
    entry.addProperty("blocks", world.blockMap.size());
    entry.addProperty("kinds", kinds.size());
    if (!world.blockMap.isEmpty()) {
      JsonArray size = new JsonArray();
      size.add(new com.google.gson.JsonPrimitive((int) world.getSize().x));
      size.add(new com.google.gson.JsonPrimitive((int) world.getSize().y));
      size.add(new com.google.gson.JsonPrimitive((int) world.getSize().z));
      entry.add("size", size);
    }
    JsonObject controls = new JsonObject();
    controls.addProperty("tier", data.getMaxTotalTier());
    for (Object limit : ((Map<?, ?>) data.getChannelMaxTierMap()).entrySet())
      controls.addProperty(
        (String) ((Map.Entry<?, ?>) limit).getKey(),
        (Integer) ((Map.Entry<?, ?>) limit).getValue()
      );
    entry.add("controls", controls);
    entry.addProperty("milliseconds", (System.nanoTime() - started) / 1_000_000);
    return entry;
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
