package com.github.dcysteine.nesql.exporter.main;

import codechicken.nei.ItemList;
import codechicken.nei.NEIClientConfig;
import codechicken.nei.PositionedStack;
import codechicken.nei.recipe.GuiCraftingRecipe;
import codechicken.nei.recipe.GuiRecipe;
import codechicken.nei.recipe.GuiRecipeTab;
import codechicken.nei.recipe.GuiUsageRecipe;
import codechicken.nei.recipe.HandlerInfo;
import codechicken.nei.recipe.ICraftingHandler;
import codechicken.nei.recipe.IRecipeHandler;
import codechicken.nei.recipe.IUsageHandler;
import codechicken.nei.recipe.RecipeCatalysts;
import codechicken.nei.recipe.StackInfo;
import codechicken.nei.recipe.TemplateRecipeHandler;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import cpw.mods.fml.common.FMLCommonHandler;
import cpw.mods.fml.common.eventhandler.SubscribeEvent;
import cpw.mods.fml.common.gameevent.TickEvent;
import java.io.File;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import net.minecraft.client.Minecraft;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.util.ScreenShotHelper;
import net.minecraft.world.WorldSettings;
import net.minecraft.world.WorldType;
import net.minecraftforge.fluids.Fluid;
import net.minecraftforge.fluids.FluidRegistry;
import net.minecraftforge.fluids.FluidStack;
import thaumcraft.common.lib.research.ResearchManager;
import thaumcraft.common.lib.research.ScanManager;

/**
 * Opt-in, read-only NEI handler ground-truth capture for a disposable GTNH client.
 *
 * <p>Records what NEI itself registers and resolves: every crafting and usage
 * handler in registration order, the order value from
 * {@code NEIClientConfig.getHandlerOrder}, the {@code HandlerInfo} tab icon and
 * dimensions from {@code GuiRecipeTab.getHandlerInfo}, catalysts from
 * {@code RecipeCatalysts}, and representative positioned-stack geometry. For a
 * fixed sample of items it records the ordered handler list that
 * {@code GuiCraftingRecipe.getCraftingHandlers} and
 * {@code GuiUsageRecipe.getUsageHandlers} return, opens the real GUI, records
 * the first tab and page counts, and saves a screenshot of every tab.
 */
public final class BrowserNeiParityExporter {

  private static final int SETTLE_TICKS = 400;
  private static final int SCREENSHOT_WAIT_TICKS = 12;
  private static final int MAX_TABS_PER_DIRECTION = 80;
  private static final int SAMPLE_PAGES_PER_HANDLER = 2;

  private final File output = new File(System.getProperty("browser.nei.parity.output"));
  private int ticks;
  private int settledTicks;
  private boolean worldRequested;
  private boolean itemLoadRequested;
  private boolean dataCaptured;
  private boolean finished;
  private final List<Shot> shots = new ArrayList<>();
  private int shotIndex;
  private int shotWait;
  private JsonObject root;

  private static final class Shot {

    final String sampleId;
    final String direction;
    final ItemStack stack;
    final int tab;

    Shot(String sampleId, String direction, ItemStack stack, int tab) {
      this.sampleId = sampleId;
      this.direction = direction;
      this.stack = stack;
      this.tab = tab;
    }
  }

  public static void install() {
    if (System.getProperty("browser.nei.parity.output") != null) FMLCommonHandler.instance()
      .bus()
      .register(new BrowserNeiParityExporter());
  }

  @SubscribeEvent
  public void tick(TickEvent.ClientTickEvent event) {
    if (event.phase != TickEvent.Phase.END || finished) return;
    Minecraft client = Minecraft.getMinecraft();
    try {
      if (++ticks < 40) return;
      if (client.thePlayer == null) {
        if (!worldRequested && client.currentScreen != null) {
          worldRequested = true;
          WorldSettings settings = new WorldSettings(
            8675309L,
            WorldSettings.GameType.CREATIVE,
            false,
            false,
            WorldType.FLAT
          );
          client.launchIntegratedServer("browser-nei-parity", "browser-nei-parity", settings);
        }
        return;
      }
      if (!itemLoadRequested) {
        itemLoadRequested = true;
        ItemList.loadItems();
      }
      // PositionedStack expands wildcard metadata through ItemList; wait for it.
      if (!ItemList.loadFinished || ItemList.items.isEmpty()) return;
      if (++settledTicks < SETTLE_TICKS) return;
      if (!dataCaptured) {
        dataCaptured = true;
        output.mkdirs();
        root = captureData();
        write();
        return;
      }
      try {
        screenshotStep(client);
      } catch (Throwable error) {
        // One unrenderable tab must not hide the remaining comparisons.
        error.printStackTrace();
        root.addProperty("screenshotError" + shotIndex, error.toString());
        shotWait = 0;
        shotIndex++;
      }
    } catch (Throwable error) {
      error.printStackTrace();
      if (root == null) root = new JsonObject();
      root.addProperty("error", error.toString());
      finish(client);
    }
  }

  private void finish(Minecraft client) {
    finished = true;
    try {
      write();
    } catch (Throwable error) {
      error.printStackTrace();
    }
    client.shutdown();
  }

  private void write() throws Exception {
    Files.write(
      new File(output, "nei-parity.json").toPath(),
      new GsonBuilder()
        .setPrettyPrinting()
        .disableHtmlEscaping()
        .create()
        .toJson(root)
        .getBytes(StandardCharsets.UTF_8)
    );
  }

  // ---------------------------------------------------------------- data

  private JsonObject captureData() throws Exception {
    JsonObject result = new JsonObject();
    result.addProperty("schemaVersion", 1);
    result.addProperty("neiItemCount", ItemList.items.size());
    JsonObject config = new JsonObject();
    config.addProperty("jeiStyleRecipeCatalysts", NEIClientConfig.getJEIStyleRecipeCatalysts());
    JsonArray hidden = new JsonArray();
    for (String name : new java.util.TreeSet<>(NEIClientConfig.hiddenHandlers))
      hidden.add(new com.google.gson.JsonPrimitive(name));
    config.add("hiddenHandlers", hidden);
    JsonArray serial = new JsonArray();
    for (String name : new java.util.TreeSet<>(NEIClientConfig.serialHandlers))
      serial.add(new com.google.gson.JsonPrimitive(name));
    config.add("serialHandlers", serial);
    JsonObject ordering = new JsonObject();
    for (String key : new java.util.TreeSet<>(NEIClientConfig.handlerOrdering.keySet())) {
      ordering.addProperty(key, NEIClientConfig.handlerOrdering.get(key));
    }
    config.add("handlerOrdering", ordering);
    result.add("config", config);

    JsonObject registry = new JsonObject();
    registry.add(
      "crafting",
      handlers(GuiCraftingRecipe.serialCraftingHandlers, GuiCraftingRecipe.craftinghandlers)
    );
    registry.add(
      "usage",
      handlers(GuiUsageRecipe.serialUsageHandlers, GuiUsageRecipe.usagehandlers)
    );
    result.add("registry", registry);
    System.out.println("[BrowserNeiParityExporter] registry captured");

    // NEI's own "all" query (GuiCraftingRecipe.buildAllRecipesHandler) gives
    // the global page geometry and recipe count of every crafting handler.
    JsonArray all = new JsonArray();
    for (ICraftingHandler handler : BrowserNeiRegistryCapture.recipeLists()) {
      all.add(resolvedHandler(handler, SAMPLE_PAGES_PER_HANDLER));
    }
    result.add("allCrafting", all);
    captureBackgrounds(new File(output, "backgrounds"));
    try (
      java.io.Writer writer = Files.newBufferedWriter(
        new File(output, "nei-diagrams.json").toPath(),
        StandardCharsets.UTF_8
      )
    ) {
      new GsonBuilder()
        .disableHtmlEscaping()
        .create()
        .toJson(
          BrowserOreDiagramExporter.exportMaterials(
            BrowserNeiRegistryCapture::localGoodsId,
            stack -> "f:" + stack.getFluid().getName()
          ),
          writer
        );
    }
    // Debug the export-time registry capture on the same client.
    BrowserNeiRegistryCapture.captureClientThread();
    try (
      java.io.Writer writer = Files.newBufferedWriter(
        new File(output, "nei-registry.json").toPath(),
        StandardCharsets.UTF_8
      )
    ) {
      new GsonBuilder()
        .disableHtmlEscaping()
        .create()
        .toJson(BrowserNeiRegistryCapture.export(null, null), writer);
    }
    System.out.println("[BrowserNeiParityExporter] registry pages captured");
    System.out.println("[BrowserNeiParityExporter] all-recipes geometry captured: " + all.size());

    result.add("samples", captureSamples(shots));
    return result;
  }

  // Equal priorities keep registration order, which can differ between launches.
  // Record the reference in the same JVM as the exported dataset.
  static void writeSampleReference() throws Exception {
    String destination = System.getProperty("nesql.nei.reference");
    if (destination == null) return;
    JsonObject result = new JsonObject();
    result.addProperty("schemaVersion", 1);
    result.add("samples", captureSamples(null));
    try (
      java.io.Writer writer = Files.newBufferedWriter(
        Paths.get(destination),
        StandardCharsets.UTF_8,
        java.nio.file.StandardOpenOption.CREATE_NEW
      )
    ) {
      new GsonBuilder().disableHtmlEscaping().create().toJson(result, writer);
    }
  }

  private static JsonArray captureSamples(List<Shot> shots) throws Exception {
    JsonArray samples = new JsonArray();
    String sampleFile = System.getProperty("browser.nei.parity.samples");
    JsonObject definition = new JsonParser()
      .parse(new String(Files.readAllBytes(Paths.get(sampleFile)), StandardCharsets.UTF_8))
      .getAsJsonObject();
    for (JsonElement element : definition.getAsJsonArray("samples")) {
      JsonObject sample = element.getAsJsonObject();
      String id = sample.get("id").getAsString();
      JsonObject captured = new JsonObject();
      captured.addProperty("id", id);
      captured.add("definition", sample);
      try {
        ItemStack stack = resolveSample(sample, captured);
        captured.add("stack", item(stack));
        // Items Containing Aspect answers only for items the player has scanned.
        ResearchManager.completeScannedObjectUnsaved(
          Minecraft.getMinecraft().thePlayer.getCommandSenderName(),
          "@" + ScanManager.generateItemHash(stack.getItem(), stack.getItemDamage())
        );
        captured.addProperty(
          "fluidDisplay",
          String.valueOf(callOrNull(StackInfo.class, "isFluidDisplayItem", stack))
        );
        captured.add(
          "recipes",
          directionHandlers(
            new ArrayList<IRecipeHandler>(GuiCraftingRecipe.getCraftingHandlers("item", stack))
          )
        );
        captured.add(
          "usages",
          directionHandlers(
            new ArrayList<IRecipeHandler>(GuiUsageRecipe.getUsageHandlers("item", stack))
          )
        );
        if (shots != null) {
          int recipes = captured.getAsJsonArray("recipes").size();
          int usages = captured.getAsJsonArray("usages").size();
          for (int tab = 0; tab < Math.min(recipes, MAX_TABS_PER_DIRECTION); tab++) shots.add(
            new Shot(id, "recipes", stack, tab)
          );
          for (int tab = 0; tab < Math.min(usages, MAX_TABS_PER_DIRECTION); tab++) shots.add(
            new Shot(id, "usages", stack, tab)
          );
        }
      } catch (Throwable error) {
        error.printStackTrace();
        captured.addProperty("error", error.toString());
      }
      samples.add(captured);
      System.out.println("[BrowserNeiParityExporter] sample " + id);
    }
    return samples;
  }

  private static JsonArray handlers(
    List<? extends IRecipeHandler> serial,
    List<? extends IRecipeHandler> parallel
  ) {
    JsonArray out = new JsonArray();
    int index = 0;
    for (IRecipeHandler handler : serial) {
      JsonObject entry = handler(handler);
      entry.addProperty("registrationIndex", index++);
      entry.addProperty("serial", true);
      out.add(entry);
    }
    for (IRecipeHandler handler : parallel) {
      JsonObject entry = handler(handler);
      entry.addProperty("registrationIndex", index++);
      entry.addProperty("serial", false);
      out.add(entry);
    }
    return out;
  }

  /** Static handler facts, exactly as NEI resolves them for its tab widget. */
  private static JsonObject handler(IRecipeHandler handler) {
    JsonObject entry = new JsonObject();
    entry.addProperty("class", handler.getClass().getName());
    entry.addProperty("handlerId", safe(() -> handler.getHandlerId()));
    entry.addProperty("overlayIdentifier", safe(() -> handler.getOverlayIdentifier()));
    entry.addProperty("handlerKey", safe(() -> NEIClientConfig.HANDLER_ID_FUNCTION.apply(handler)));
    entry.addProperty("recipeName", safe(() -> handler.getRecipeName()));
    entry.addProperty("recipeTabName", safe(() -> handler.getRecipeTabName()));
    entry.addProperty("order", NEIClientConfig.getHandlerOrder(handler));
    String overlay = handler.getOverlayIdentifier();
    String orderKey =
      overlay != null && NEIClientConfig.handlerOrdering.containsKey(overlay)
        ? overlay
        : NEIClientConfig.handlerOrdering.containsKey(handler.getHandlerId())
          ? handler.getHandlerId()
          : null;
    entry.addProperty("orderKey", orderKey);
    entry.addProperty(
      "hidden",
      NEIClientConfig.hiddenHandlers.contains(handler.getHandlerId()) ||
        (overlay != null && NEIClientConfig.hiddenHandlers.contains(overlay))
    );
    try {
      HandlerInfo info = GuiRecipeTab.getHandlerInfo(handler);
      JsonObject infoJson = new JsonObject();
      infoJson.addProperty("default", info == GuiRecipeTab.DEFAULT_HANDLER_INFO);
      infoJson.addProperty("handlerName", info.getHandlerName());
      infoJson.addProperty("modName", info.getModName());
      infoJson.addProperty("modId", info.getModId());
      infoJson.addProperty("width", info.getWidth());
      infoJson.addProperty("height", info.getHeight());
      infoJson.addProperty("yShift", info.getYShift());
      infoJson.addProperty("maxRecipesPerPage", info.getMaxRecipesPerPage());
      infoJson.addProperty("showFavoritesButton", info.getShowFavoritesButton());
      infoJson.addProperty("showOverlayButton", info.getShowOverlayButton());
      infoJson.add(
        "itemStack",
        info.getItemStack() == null ? JsonNull.INSTANCE : item(info.getItemStack())
      );
      infoJson.add("image", reflect(info.getImage()));
      entry.add("handlerInfo", infoJson);
    } catch (Throwable error) {
      entry.addProperty("handlerInfoError", error.toString());
    }
    try {
      entry.add("catalysts", stacks(RecipeCatalysts.getRecipeCatalysts(handler)));
    } catch (Throwable error) {
      entry.addProperty("catalystError", error.toString());
    }
    if (handler instanceof TemplateRecipeHandler) {
      TemplateRecipeHandler template = (TemplateRecipeHandler) handler;
      entry.addProperty("guiTexture", safe(() -> template.getGuiTexture()));
      entry.addProperty("recipesPerPage", template.recipiesPerPage());
      entry.addProperty("drawBackgroundOwner", owner(handler, "drawBackground", int.class));
      entry.addProperty("drawExtrasOwner", owner(handler, "drawExtras", int.class));
      entry.addProperty("drawForegroundOwner", owner(handler, "drawForeground", int.class));
      JsonArray rects = new JsonArray();
      for (Object rect : template.transferRects) {
        JsonObject r = new JsonObject();
        try {
          java.awt.Rectangle bounds = (java.awt.Rectangle) declared(rect, "rect");
          r.addProperty("x", bounds.x);
          r.addProperty("y", bounds.y);
          r.addProperty("width", bounds.width);
          r.addProperty("height", bounds.height);
          r.addProperty("outputId", String.valueOf(declared(rect, "outputId")));
        } catch (Throwable error) {
          r.addProperty("error", error.toString());
        }
        rects.add(r);
      }
      entry.add("transferRects", rects);
    } else {
      entry.addProperty("drawBackgroundOwner", owner(handler, "drawBackground", int.class));
      entry.addProperty("drawForegroundOwner", owner(handler, "drawForeground", int.class));
    }
    return entry;
  }

  private static String owner(Object handler, String name, Class<?>... types) {
    for (Class<?> type = handler.getClass(); type != null; type = type.getSuperclass()) {
      try {
        Method method = type.getDeclaredMethod(name, types);
        if (!Modifier.isAbstract(method.getModifiers())) return type.getName();
      } catch (NoSuchMethodException ignored) {}
    }
    return null;
  }

  private static JsonArray directionHandlers(List<IRecipeHandler> handlers) {
    JsonArray out = new JsonArray();
    for (IRecipeHandler handler : handlers)
      out.add(resolvedHandler(handler, SAMPLE_PAGES_PER_HANDLER));
    return out;
  }

  /** A query result: identity, count and the first recipes' positioned stacks. */
  private static JsonObject resolvedHandler(IRecipeHandler handler, int pages) {
    JsonObject entry = new JsonObject();
    entry.addProperty("class", handler.getClass().getName());
    entry.addProperty("handlerKey", safe(() -> NEIClientConfig.HANDLER_ID_FUNCTION.apply(handler)));
    entry.addProperty(
      "handlerName",
      safe(() -> GuiRecipeTab.getHandlerInfo(handler).getHandlerName())
    );
    entry.addProperty("recipeName", safe(() -> handler.getRecipeName()));
    entry.addProperty("recipeTabName", safe(() -> handler.getRecipeTabName()));
    entry.addProperty("order", NEIClientConfig.getHandlerOrder(handler));
    int count = handler.numRecipes();
    entry.addProperty("numRecipes", count);
    JsonArray recipes = new JsonArray();
    for (int index = 0; index < Math.min(count, pages); index++) {
      JsonObject recipe = new JsonObject();
      try {
        recipe.addProperty("height", handler.getRecipeHeight(index));
        recipe.add("ingredients", stacks(handler.getIngredientStacks(index)));
        recipe.add("others", stacks(handler.getOtherStacks(index)));
        PositionedStack result = handler.getResultStack(index);
        recipe.add("result", result == null ? JsonNull.INSTANCE : stack(result));
      } catch (Throwable error) {
        recipe.addProperty("error", error.toString());
      }
      recipes.add(recipe);
    }
    entry.add("recipes", recipes);
    return entry;
  }

  private static JsonArray stacks(List<PositionedStack> positions) {
    JsonArray out = new JsonArray();
    if (positions == null) return out;
    for (PositionedStack position : positions) if (position != null) out.add(stack(position));
    return out;
  }

  private static JsonObject stack(PositionedStack position) {
    JsonObject slot = new JsonObject();
    slot.addProperty("class", position.getClass().getName());
    slot.addProperty("x", position.relx);
    slot.addProperty("y", position.rely);
    for (String name : new String[] { "width", "height", "w", "h" }) {
      try {
        Field field = position.getClass().getField(name);
        slot.addProperty(name, ((Number) field.get(position)).intValue());
      } catch (Throwable ignored) {}
    }
    JsonArray alternatives = new JsonArray();
    int added = 0;
    if (position.items != null) for (ItemStack item : position.items) {
      if (item == null || item.getItem() == null) continue;
      if (added++ >= 24) break;
      alternatives.add(item(item));
    }
    slot.addProperty("alternativeCount", position.items == null ? 0 : position.items.length);
    slot.add("alternatives", alternatives);
    return slot;
  }

  private static JsonObject item(ItemStack stack) {
    JsonObject item = new JsonObject();
    String registryName = Item.itemRegistry.getNameForObject(stack.getItem());
    item.addProperty("registryName", registryName);
    item.addProperty("damage", stack.getItemDamage());
    item.addProperty("amount", stack.stackSize);
    String nbt = stack.hasTagCompound() ? stack.getTagCompound().toString() : null;
    if (nbt != null) item.addProperty("nbtSha1", sha1(nbt));
    if (nbt != null && nbt.length() <= 400) item.addProperty("nbt", nbt);
    item.addProperty(
      "goodsId",
      "i:" + registryName + ":" + stack.getItemDamage() + (nbt == null ? "" : ":" + sha1(nbt))
    );
    item.addProperty("displayName", safe(() -> stack.getDisplayName()));
    try {
      FluidStack fluid = StackInfo.getFluid(stack);
      if (fluid != null && fluid.getFluid() != null) {
        item.addProperty("fluid", "f:" + fluid.getFluid().getName());
        item.addProperty("fluidAmount", fluid.amount);
      }
    } catch (Throwable ignored) {}
    return item;
  }

  private static JsonElement reflect(Object value) {
    if (value == null) return JsonNull.INSTANCE;
    JsonObject out = new JsonObject();
    out.addProperty("class", value.getClass().getName());
    for (
      Class<?> type = value.getClass();
      type != null && type != Object.class;
      type = type.getSuperclass()
    ) {
      for (Field field : type.getDeclaredFields()) {
        if (Modifier.isStatic(field.getModifiers())) continue;
        try {
          field.setAccessible(true);
          Object v = field.get(value);
          if (v instanceof Number) out.addProperty(field.getName(), (Number) v);
          else if (v instanceof Boolean) out.addProperty(field.getName(), (Boolean) v);
          else if (v != null) out.addProperty(field.getName(), String.valueOf(v));
        } catch (Throwable ignored) {}
      }
    }
    return out;
  }

  private static ItemStack resolveSample(JsonObject sample, JsonObject captured) throws Exception {
    ItemStack stack = null;
    if (sample.has("item")) {
      Item item = (Item) Item.itemRegistry.getObject(sample.get("item").getAsString());
      if (item != null) stack = new ItemStack(item, 1, sample.get("damage").getAsInt());
    } else if (sample.has("fluid")) {
      Fluid fluid = FluidRegistry.getFluid(sample.get("fluid").getAsString());
      if (fluid == null) throw new IllegalStateException("Unknown fluid " + sample.get("fluid"));
      // NEI 2.8 represents a queried fluid with its own ItemFluidDisplay;
      // GuiRecipe normalizes other fluid containers to the same stack.
      stack = (ItemStack) Class.forName("codechicken.nei.item.ItemFluidDisplay")
        .getMethod("createStack", FluidStack.class)
        .invoke(null, new FluidStack(fluid, 1000));
    } else if (sample.has("cropsnh")) {
      stack = cropSeed(captured, sample.get("cropsnh").getAsString());
    }
    String label = sample.has("label") ? sample.get("label").getAsString() : null;
    if (
      sample.has("item") &&
      label != null &&
      (stack == null || !label.equals(safe(stack::getDisplayName)))
    ) {
      // Pinned IDs are the first choice; an exact display-name match in NEI's
      // own item list is the documented fallback, and the result is recorded.
      captured.addProperty("pinnedStackName", stack == null ? null : safe(stack::getDisplayName));
      String mod = sample.get("item").getAsString().split(":")[0] + ":";
      for (ItemStack candidate : ItemList.items) {
        String candidateName = Item.itemRegistry.getNameForObject(candidate.getItem());
        if (candidateName == null || !candidateName.startsWith(mod)) continue;
        if (label.equals(safe(candidate::getDisplayName))) {
          stack = candidate.copy();
          captured.addProperty("resolvedBy", "displayName");
          break;
        }
      }
    }
    if (stack == null) throw new IllegalStateException("Cannot resolve sample " + sample);
    return stack;
  }

  private static ItemStack cropSeed(JsonObject captured, String selector) throws Exception {
    Class<?> registryType = Class.forName(
      "com.gtnewhorizon.cropsnh.farming.registries.CropRegistry"
    );
    Object registry = registryType.getField("instance").get(null);
    Object stats = Class.forName("com.gtnewhorizon.cropsnh.farming.SeedStats")
      .getField("DEFAULT_ANALYZED")
      .get(null);
    for (Object crop : (Collection<?>) call(registry, "getAllInRegistrationOrder")) {
      if (Boolean.TRUE.equals(call(crop, "hideFromNEI"))) continue;
      Object requirements;
      if ("first-with-block-below".equals(selector)) {
        requirements = callOrNull(crop, "getSubSoilsForNEI", true);
        if (requirements == null) requirements = callOrNull(crop, "getBlocksUnderForNEI", true);
      } else if ("first-with-growth-requirement".equals(selector)) {
        requirements = callOrNull(crop, "getGrowthRequirements");
        if (requirements == null) requirements = callOrNull(crop, "getRequirements");
      } else throw new IllegalArgumentException("Unknown seed selector " + selector);
      if (
        !(requirements instanceof Collection) || ((Collection<?>) requirements).isEmpty()
      ) continue;
      captured.addProperty("cropId", String.valueOf(call(crop, "getId")));
      return (ItemStack) call(crop, "getSeedItem", stats);
    }
    throw new IllegalStateException("No CropsNH crop matched " + selector);
  }

  private static Object callOrNull(Object target, String name, Object... args) {
    try {
      return call(target, name, args);
    } catch (Throwable error) {
      return null;
    }
  }

  private static Object call(Object target, String name, Object... args) throws Exception {
    Class<?> type = target instanceof Class ? (Class<?>) target : target.getClass();
    Object receiver = target instanceof Class ? null : target;
    for (Method method : type.getMethods()) {
      if (method.getName().equals(name) && method.getParameterTypes().length == args.length) {
        return method.invoke(receiver, args);
      }
    }
    throw new NoSuchMethodException(type.getName() + "." + name);
  }

  private static Object declared(Object target, String name) throws Exception {
    for (Class<?> type = target.getClass(); type != null; type = type.getSuperclass()) {
      try {
        Field field = type.getDeclaredField(name);
        field.setAccessible(true);
        return field.get(target);
      } catch (NoSuchFieldException ignored) {}
    }
    throw new NoSuchFieldException(name);
  }

  // --------------------------------------------------------- screenshots

  private void screenshotStep(Minecraft client) throws Exception {
    if (shotIndex >= shots.size()) {
      root.addProperty("screenshotCount", shots.size());
      finish(client);
      return;
    }
    Shot shot = shots.get(shotIndex);
    if (shotWait == 0) {
      boolean sameGui =
        shotIndex > 0 &&
        client.currentScreen instanceof GuiRecipe &&
        shots.get(shotIndex - 1).sampleId.equals(shot.sampleId) &&
        shots.get(shotIndex - 1).direction.equals(shot.direction);
      if (!sameGui) {
        client.displayGuiScreen(null);
        boolean opened = shot.direction.equals("recipes")
          ? GuiCraftingRecipe.openRecipeGui("item", shot.stack.copy())
          : GuiUsageRecipe.openRecipeGui("item", shot.stack.copy());
        if (!opened) throw new IllegalStateException("NEI did not open " + shot.sampleId);
        recordGui(client, shot, true);
      }
      if (shot.tab > 0) {
        Method page = GuiRecipe.class.getDeclaredMethod("setRecipePage", int.class);
        page.setAccessible(true);
        page.invoke(client.currentScreen, shot.tab);
      }
      shotWait = 1;
      return;
    }
    if (++shotWait < SCREENSHOT_WAIT_TICKS) return;
    try {
      recordGui(client, shot, false);
    } catch (Throwable error) {
      error.printStackTrace();
    }
    String name = String.format("%s-%s-%02d.png", shot.sampleId, shot.direction, shot.tab);
    ScreenShotHelper.saveScreenshot(
      output,
      name,
      client.displayWidth,
      client.displayHeight,
      client.getFramebuffer()
    );
    shotWait = 0;
    shotIndex++;
  }

  /** Record the GUI's own tab list, first tab and page counts. */
  private void recordGui(Minecraft client, Shot shot, boolean opening) throws Exception {
    if (!(client.currentScreen instanceof GuiRecipe)) return;
    GuiRecipe<?> gui = (GuiRecipe<?>) client.currentScreen;
    JsonObject sample = null;
    for (JsonElement element : root.getAsJsonArray("samples")) {
      if (element.getAsJsonObject().get("id").getAsString().equals(shot.sampleId)) {
        sample = element.getAsJsonObject();
      }
    }
    if (sample == null) return;
    String key = shot.direction + "Gui";
    if (opening) {
      JsonObject state = new JsonObject();
      state.addProperty("openedTab", gui.recipetype);
      JsonArray tabs = new JsonArray();
      for (Object handler : gui.currenthandlers) {
        JsonObject tab = new JsonObject();
        tab.addProperty(
          "handlerKey",
          NEIClientConfig.HANDLER_ID_FUNCTION.apply((IRecipeHandler) handler)
        );
        tab.addProperty("recipeTabName", ((IRecipeHandler) handler).getRecipeTabName());
        tabs.add(tab);
      }
      state.add("tabs", tabs);
      state.add("pages", new JsonArray());
      state.addProperty("displayWidth", client.displayWidth);
      state.addProperty("displayHeight", client.displayHeight);
      sample.add(key, state);
      return;
    }
    JsonObject state = sample.getAsJsonObject(key);
    Field field = GuiRecipe.class.getDeclaredField("handlerPages");
    field.setAccessible(true);
    Object pages = field.get(gui);
    JsonObject page = new JsonObject();
    page.addProperty("tab", gui.recipetype);
    page.addProperty("numPages", ((Number) call(pages, "getNumPages")).intValue());
    page.addProperty("numRecipes", ((Number) call(pages, "getNumRecipes")).intValue());
    // Runtime GuiContainer fields carry their SRG names.
    String[][] names = {
      { "guiLeft", "field_147003_i" },
      { "guiTop", "field_147009_r" },
      { "xSize", "field_146999_f" },
      { "ySize", "field_147000_g" },
    };
    for (String[] name : names) {
      for (String candidate : name) {
        try {
          Field bounds = net.minecraft.client.gui.inventory.GuiContainer.class.getDeclaredField(
            candidate
          );
          bounds.setAccessible(true);
          page.addProperty(name[0], bounds.getInt(gui));
          break;
        } catch (NoSuchFieldException ignored) {}
      }
    }
    state.getAsJsonArray("pages").add(page);
  }

  // ---------------------------------------------------------- backgrounds

  /**
   * Render each non-GT handler's drawBackground(0) at GUI scale 1 into a
   * transparent framebuffer. The result is exactly what NEI paints behind the
   * first recipe, with the active resource pack (Shadow UI in this client).
   */
  private static void captureBackgrounds(File directory) throws Exception {
    directory.mkdirs();
    Minecraft minecraft = Minecraft.getMinecraft();
    JsonArray index = new JsonArray();
    for (ICraftingHandler handler : BrowserNeiRegistryCapture.recipeLists()) {
      if (handler.getClass().getName().startsWith("gregtech.")) continue;
      JsonObject entry = new JsonObject();
      entry.addProperty("class", handler.getClass().getName());
      entry.addProperty("overlayIdentifier", handler.getOverlayIdentifier());
      entry.addProperty("tabName", safe(handler::getRecipeTabName));
      try {
        HandlerInfo info = GuiRecipeTab.getHandlerInfo(handler);
        int width = Math.max(1, info.getWidth());
        int height = Math.max(1, Math.max(info.getHeight(), handler.getRecipeHeight(0)));
        String name = String.format("%03d.png", index.size());
        renderBackground(minecraft, handler, width, height, new File(directory, name));
        entry.addProperty("file", name);
        entry.addProperty("width", width);
        entry.addProperty("height", height);
      } catch (Throwable error) {
        entry.addProperty("error", error.toString());
      }
      index.add(entry);
    }
    minecraft.getFramebuffer().bindFramebuffer(true);
    Files.write(
      new File(directory, "index.json").toPath(),
      new GsonBuilder().setPrettyPrinting().create().toJson(index).getBytes(StandardCharsets.UTF_8)
    );
    System.out.println("[BrowserNeiParityExporter] backgrounds: " + index.size());
  }

  private static void renderBackground(
    Minecraft minecraft,
    IRecipeHandler handler,
    int width,
    int height,
    File file
  ) throws Exception {
    net.minecraft.client.shader.Framebuffer buffer = new net.minecraft.client.shader.Framebuffer(
      width,
      height,
      true
    );
    try {
      buffer.setFramebufferColor(0f, 0f, 0f, 0f);
      buffer.framebufferClear();
      buffer.bindFramebuffer(true);
      org.lwjgl.opengl.GL11.glMatrixMode(org.lwjgl.opengl.GL11.GL_PROJECTION);
      org.lwjgl.opengl.GL11.glPushMatrix();
      org.lwjgl.opengl.GL11.glLoadIdentity();
      org.lwjgl.opengl.GL11.glOrtho(0, width, height, 0, 1000, 3000);
      org.lwjgl.opengl.GL11.glMatrixMode(org.lwjgl.opengl.GL11.GL_MODELVIEW);
      org.lwjgl.opengl.GL11.glPushMatrix();
      org.lwjgl.opengl.GL11.glLoadIdentity();
      org.lwjgl.opengl.GL11.glTranslatef(0f, 0f, -2000f);
      org.lwjgl.opengl.GL11.glDisable(org.lwjgl.opengl.GL11.GL_LIGHTING);
      org.lwjgl.opengl.GL11.glEnable(org.lwjgl.opengl.GL11.GL_TEXTURE_2D);
      org.lwjgl.opengl.GL11.glEnable(org.lwjgl.opengl.GL11.GL_BLEND);
      org.lwjgl.opengl.GL11.glBlendFunc(
        org.lwjgl.opengl.GL11.GL_SRC_ALPHA,
        org.lwjgl.opengl.GL11.GL_ONE_MINUS_SRC_ALPHA
      );
      org.lwjgl.opengl.GL11.glColor4f(1f, 1f, 1f, 1f);
      try {
        handler.drawBackground(0);
      } finally {
        org.lwjgl.opengl.GL11.glMatrixMode(org.lwjgl.opengl.GL11.GL_PROJECTION);
        org.lwjgl.opengl.GL11.glPopMatrix();
        org.lwjgl.opengl.GL11.glMatrixMode(org.lwjgl.opengl.GL11.GL_MODELVIEW);
        org.lwjgl.opengl.GL11.glPopMatrix();
      }
      java.nio.ByteBuffer pixels = org.lwjgl.BufferUtils.createByteBuffer(width * height * 4);
      org.lwjgl.opengl.GL11.glReadPixels(
        0,
        0,
        width,
        height,
        org.lwjgl.opengl.GL11.GL_RGBA,
        org.lwjgl.opengl.GL11.GL_UNSIGNED_BYTE,
        pixels
      );
      java.awt.image.BufferedImage image = new java.awt.image.BufferedImage(
        width,
        height,
        java.awt.image.BufferedImage.TYPE_INT_ARGB
      );
      for (int y = 0; y < height; y++) for (int x = 0; x < width; x++) {
        int i = ((height - 1 - y) * width + x) * 4;
        int r = pixels.get(i) & 255,
          g = pixels.get(i + 1) & 255,
          b = pixels.get(i + 2) & 255,
          a = pixels.get(i + 3) & 255;
        image.setRGB(x, y, (a << 24) | (r << 16) | (g << 8) | b);
      }
      javax.imageio.ImageIO.write(image, "png", file);
    } finally {
      buffer.unbindFramebuffer();
      buffer.deleteFramebuffer();
    }
  }

  // ---------------------------------------------------------------- util

  private interface Supplier {
    String get() throws Exception;
  }

  private static String safe(Supplier supplier) {
    try {
      return supplier.get();
    } catch (Throwable error) {
      return null;
    }
  }

  private static String sha1(String value) {
    try {
      byte[] digest = MessageDigest.getInstance("SHA-1").digest(
        value.getBytes(StandardCharsets.UTF_8)
      );
      StringBuilder out = new StringBuilder();
      for (byte b : digest) out.append(String.format("%02x", b));
      return out.toString();
    } catch (Exception error) {
      throw new IllegalStateException(error);
    }
  }
}
