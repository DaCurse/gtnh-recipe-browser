package com.github.dcysteine.nesql.exporter.main;

import codechicken.nei.NEIClientConfig;
import codechicken.nei.PositionedStack;
import codechicken.nei.recipe.GuiCraftingRecipe;
import codechicken.nei.recipe.GuiRecipeTab;
import codechicken.nei.recipe.GuiUsageRecipe;
import codechicken.nei.recipe.HandlerInfo;
import codechicken.nei.recipe.ICraftingHandler;
import codechicken.nei.recipe.IRecipeHandler;
import codechicken.nei.recipe.RecipeCatalysts;
import codechicken.nei.recipe.StackInfo;
import codechicken.nei.recipe.TemplateRecipeHandler;
import com.github.dcysteine.nesql.exporter.util.ItemNbt;
import com.github.dcysteine.nesql.exporter.util.LetterWidths;
import com.github.dcysteine.nesql.still.StillClock;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collection;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.function.Predicate;
import net.minecraft.block.Block;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.FontRenderer;
import net.minecraft.init.Blocks;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.util.ResourceLocation;
import net.minecraftforge.fluids.FluidStack;

/**
 * Captures NEI's handler registry and the native pages of every handler that
 * answers NEI's own "all" query.
 *
 * <p>Two phases: {@link #captureClientThread()} runs on the render thread,
 * because handlers draw while we record the text they draw and the stacks
 * they position. {@link #export} runs later on the exporter thread and turns
 * the retained {@link ItemStack}s into canonical goods IDs through the NESQL
 * sink, so every referenced item and fluid enters the catalogue.
 *
 * <p>Sources (NotEnoughItems 2.8.176-GTNH): handler lists from
 * {@code GuiCraftingRecipe.craftinghandlers}/{@code serialCraftingHandlers}
 * and the usage equivalents; order from {@code NEIClientConfig.getHandlerOrder};
 * icon and size from {@code GuiRecipeTab.getHandlerInfo}; tab name from
 * {@code getRecipeTabName}; page roles from {@code IRecipeHandler.getSearchStacks}
 * semantics (ingredients = INPUT, {@code getResultStacks} = OUTPUT, the rest of
 * {@code getOtherStacks} = AUXILIARY).
 */
public final class BrowserNeiRegistryCapture {

  /**
   * Handlers whose pages come from another pipeline (NESQL recipe types or an
   * existing special sidecar category; kept in step with nei_registry.py).
   * Only sample geometry is kept for them. GT recipe map handlers, including
   * subclasses, are detected by their RecipeCategory.
   */
  private static final java.util.Set<String> SAMPLE_ONLY_CLASSES = new java.util.HashSet<>(
    java.util.Arrays.asList(
      "WayofTime.alchemicalWizardry.client.nei.NEIAlchemyRecipeHandler",
      "WayofTime.alchemicalWizardry.client.nei.NEIAltarRecipeHandler",
      "WayofTime.alchemicalWizardry.client.nei.NEIBloodOrbShapedHandler",
      "WayofTime.alchemicalWizardry.client.nei.NEICalcinatorHandler",
      "WayofTime.alchemicalWizardry.client.nei.NEIMeteorRecipeHandler",
      "codechicken.nei.recipe.FurnaceRecipeHandler",
      "codechicken.nei.recipe.ShapedRecipeHandler",
      "codechicken.nei.recipe.ShapelessRecipeHandler",
      "com.cubefury.vendingmachine.integration.nei.NeiRecipeHandler",
      "com.gtnewhorizon.cropsnh.compatibility.NEI.NEICropsNHCropHandler",
      "com.gtnewhorizon.cropsnh.compatibility.NEI.NEICropsNHCropstickBreedingHandler",
      "com.gtnewhorizon.cropsnh.compatibility.NEI.NEICropsNHMutationPoolHandler",
      "com.gtnewhorizons.aspectrecipeindex.nei.AlchemyRecipeHandler",
      "com.gtnewhorizons.aspectrecipeindex.nei.InfusionRecipeHandler",
      "com.gtnewhorizons.aspectrecipeindex.nei.ItemsContainingAspectHandler",
      "com.gtnewhorizons.aspectrecipeindex.nei.arcaneworkbench.ShapedArcaneRecipeHandler",
      "com.gtnewhorizons.aspectrecipeindex.nei.arcaneworkbench.ShapelessArcaneRecipeHandler",
      "com.kuba6000.mobsinfo.nei.MobHandler",
      "com.kuba6000.mobsinfo.nei.MobHandlerInfernal",
      "eu.usrv.enhancedlootbags.integration.nei.LootBagRecipeHandler",
      "fox.spiteful.avaritia.compat.nei.ExtremeShapedRecipeHandler",
      "fox.spiteful.avaritia.compat.nei.ExtremeShapelessRecipeHandler",
      "gtneioreplugin.plugin.gregtech5.PluginGT5SmallOreStat",
      "gtneioreplugin.plugin.gregtech5.PluginGT5VeinStat",
      "tconstruct.plugins.nei.RecipeHandlerCastingTable",
      "tconstruct.plugins.nei.RecipeHandlerMelting",
      "vazkii.botania.client.integration.nei.recipe.RecipeHandlerBrewery",
      "vazkii.botania.client.integration.nei.recipe.RecipeHandlerElvenTrade",
      "vazkii.botania.client.integration.nei.recipe.RecipeHandlerFloatingFlowers",
      "vazkii.botania.client.integration.nei.recipe.RecipeHandlerLexicaBotania",
      "vazkii.botania.client.integration.nei.recipe.RecipeHandlerManaPool",
      "vazkii.botania.client.integration.nei.recipe.RecipeHandlerPetalApothecary",
      "vazkii.botania.client.integration.nei.recipe.RecipeHandlerPureDaisy",
      "vazkii.botania.client.integration.nei.recipe.RecipeHandlerRunicAltar"
    )
  );
  /** NEI Custom Diagram groups already exported by BrowserOreDiagramExporter or RuntimeSpecialAdapter. */
  private static final String[] SAMPLE_ONLY_DIAGRAMS = {
    "neicustomdiagram.diagramgroup.forge.worldgenloot",
    "neicustomdiagram.diagramgroup.gregtech.oreprocessing",
    "neicustomdiagram.diagramgroup.gregtech.circuits",
    "neicustomdiagram.diagramgroup.gregtech.lenses",
    "neicustomdiagram.diagramgroup.gregtech.materialtools",
    "neicustomdiagram.diagramgroup.gregtech.materialparts",
  };
  /**
   * Mods whose sampled handlers keep every page: special records take their
   * order, and the text and slots only NEI knows, from the native pages.
   */
  private static final String[] ALL_PAGES_PACKAGES = {
    "WayofTime.alchemicalWizardry.",
    "com.cubefury.vendingmachine.",
    "com.gtnewhorizon.cropsnh.",
    "com.kuba6000.mobsinfo.",
    "eu.usrv.enhancedlootbags.",
    "gtneioreplugin.",
    "tconstruct.",
    "vazkii.botania.",
  };
  private static final String BEE_TREE =
    "hellfirepvp.beebetteratbees.client.gui.BBABGuiRecipeTreeHandler";
  private static final int SAMPLE_PAGES = 3;
  private static final int MAX_ALTERNATIVES = 256;
  private static final int MAX_PAGES_PER_HANDLER = 20000;
  private static final long LOOKUP_BUDGET_NANOS = 120_000_000_000L;
  private static final int LOOKUP_SAMPLE = 500;

  private static final class Slot {

    final String role;
    final int x;
    final int y;
    final int width;
    final int height;
    final boolean tank;
    final List<ItemStack> items = new ArrayList<>();
    /** What a tank holds when the handler draws it without an item stack. */
    final List<FluidStack> fluids = new ArrayList<>();
    /** The amount that fills a tank to the brim; 0 when the page always shows it full. */
    int capacity;
    boolean fromTop;
    int total;

    Slot(String role, java.awt.Rectangle bounds, int capacity) {
      this.role = role;
      this.x = bounds.x;
      this.y = bounds.y;
      this.width = bounds.width;
      this.height = bounds.height;
      this.tank = true;
      this.capacity = capacity;
    }

    Slot(String role, PositionedStack stack) {
      this.role = role;
      this.x = stack.relx;
      this.y = stack.rely;
      this.tank = stack.getClass().getName().endsWith("PositionedStack$Tank");
      this.width = intField(stack, "width", 16);
      this.height = intField(stack, "height", 16);
      if (tank) try {
        this.capacity = ((Number) call(stack, "getCapacity")).intValue();
        Object direction = call(stack, "getFillDirection");
        FluidStack fluid = (FluidStack) call(stack, "getFluidStack");
        this.fromTop =
          "DOWN".equals(String.valueOf(direction)) ||
          ("AUTO".equals(String.valueOf(direction)) &&
            fluid != null &&
            fluid.getFluid().isGaseous());
      } catch (Exception error) {
        throw new IllegalStateException("Unreadable NEI tank", error);
      }
      if (stack.items == null) return;
      List<ItemStack> fitting = new ArrayList<>();
      for (ItemStack item : stack.items)
        if (item != null && item.getItem() != null) fitting.add(item);
      total = fitting.size();
      // Ender IO lists mobs by their place in memory. The same ones have to stay in every run.
      if (total > MAX_ALTERNATIVES) fitting.sort(
        java.util.Comparator.comparing(BrowserNeiRegistryCapture::stackKey)
      );
      for (ItemStack item : fitting.subList(0, Math.min(total, MAX_ALTERNATIVES)))
        items.add(item.copy());
    }
  }

  private static final class Text {

    final String text;
    final float x;
    final float y;
    final int color;
    final boolean shadow;
    /** Handlers shrink labels, and some switch to the narrow font. */
    final float scale;
    final boolean small;

    Text(String text, float x, float y, int color, boolean shadow, float scale, boolean small) {
      this.text = text;
      this.x = x;
      this.y = y;
      this.color = color;
      this.shadow = shadow;
      this.scale = scale;
      this.small = small;
    }
  }

  private static final class Line {

    final double[] points;
    final java.awt.Color color;

    Line(double[] points, java.awt.Color color) {
      this.points = points;
      this.color = color;
    }
  }

  /** An icon the handler draws itself, with its own tooltip. */
  private static final class Icon {

    final ItemStack item;
    final String texture;
    final float x;
    final float y;
    final float size;
    final List<String> notes;

    Icon(ItemStack item, String texture, float x, float y, float size, List<String> notes) {
      this.item = item;
      this.texture = texture;
      this.x = x;
      this.y = y;
      this.size = size;
      this.notes = notes;
    }
  }

  /** A power bar. */
  private static final class Gauge {

    final java.awt.Rectangle bounds;
    final float level;
    final String note;

    Gauge(java.awt.Rectangle bounds, float level, String note) {
      this.bounds = bounds;
      this.level = level;
      this.note = note;
    }
  }

  private static final class Page {

    int height;
    final List<Slot> slots = new ArrayList<>();
    final List<Text> texts = new ArrayList<>();
    final List<Line> lines = new ArrayList<>();
    final List<Icon> icons = new ArrayList<>();
    final List<Gauge> gauges = new ArrayList<>();
    /** Stacks whose NEI Recipes / Usages query on this handler returns this page. */
    final Map<String, ItemStack> recipesFor = new LinkedHashMap<>();
    final Map<String, ItemStack> usagesFor = new LinkedHashMap<>();
    String error;

    /** Whether every item on the page is one of these. */
    boolean shows(java.util.Set<String> goods) {
      for (Slot slot : slots)
        for (ItemStack item : slot.items) if (!goods.contains(stackKey(item))) return false;
      return true;
    }
  }

  private static final class Handler {

    final JsonObject facts;
    final ItemStack icon;
    final List<PositionedStack> catalysts;
    final List<Page> pages = new ArrayList<>();
    final List<ItemStack> seedRecipeInputs = new ArrayList<>();
    final Map<ItemStack, List<ItemStack>> seedBags = new LinkedHashMap<>();
    int allRecipes = -1;
    boolean sampleOnly;
    IRecipeHandler craftingInstance;
    IRecipeHandler usageInstance;

    Handler(JsonObject facts, ItemStack icon, List<PositionedStack> catalysts) {
      this.facts = facts;
      this.icon = icon;
      this.catalysts = catalysts;
    }
  }

  private static Map<String, Handler> captured;
  /** Every stack NEI lists in its item panel. */
  private static final java.util.Set<String> panel = new java.util.HashSet<>();
  /** Goods drawn on pages that the item panel does not list, such as most facades. */
  private static final java.util.TreeSet<String> unlisted = new java.util.TreeSet<>();

  private BrowserNeiRegistryCapture() {}

  public static boolean isCaptured() {
    return captured != null;
  }

  // ------------------------------------------------------------ client

  /** Must run on the client thread with a GL context. */
  public static synchronized void captureClientThread() throws Exception {
    for (ItemStack stack : codechicken.nei.ItemList.items) panel.add(stackKey(stack));
    for (List<? extends IRecipeHandler> registered : java.util.Arrays.asList(
      GuiCraftingRecipe.serialCraftingHandlers,
      GuiCraftingRecipe.craftinghandlers,
      GuiUsageRecipe.serialUsageHandlers,
      GuiUsageRecipe.usagehandlers
    ))
      settleOrder(registered);
    Map<String, Handler> handlers = new LinkedHashMap<>();
    register(handlers, GuiCraftingRecipe.serialCraftingHandlers, "crafting", true);
    register(handlers, GuiCraftingRecipe.craftinghandlers, "crafting", false);
    register(handlers, GuiUsageRecipe.serialUsageHandlers, "usage", true);
    register(handlers, GuiUsageRecipe.usagehandlers, "usage", false);

    Minecraft minecraft = Minecraft.getMinecraft();
    FontRenderer original = minecraft.fontRenderer;
    Recorder recorder = new Recorder(minecraft, original);
    Field guiDrawFont = Class.forName("codechicken.lib.gui.GuiDraw").getField("fontRenderer");
    Field minecraftFont = field(Minecraft.class, "fontRenderer", "field_71466_p");
    Object guiDrawOriginal = guiDrawFont.get(null);
    guiDrawFont.set(null, recorder);
    minecraftFont.set(minecraft, recorder);
    List<ICraftingHandler> lists;
    // Handlers pick what a slot shows by the time or at random.
    StillClock.stop(0);
    try {
      lists = recipeLists(handlers);
      // Handlers whose own query hung the previous attempt, one key per line.
      java.util.Set<String> withoutLookup = new java.util.HashSet<>();
      String skipFile = System.getProperty("nesql.nei.skipLookupFile");
      if (skipFile != null) withoutLookup.addAll(
        java.nio.file.Files.readAllLines(java.nio.file.Paths.get(skipFile))
      );
      for (ICraftingHandler all : lists) {
        String key = key(all);
        Handler handler = handlers.get(key);
        if (handler == null) continue;
        ExportProgress.step("handler " + key);
        StillClock.stop(0);
        // One broken handler must not cost the other 200. Whatever was read
        // stays, and the report lists what is missing.
        try {
          captureHandler(all, handler, recorder, withoutLookup.contains(key));
        } catch (Exception | LinkageError | StackOverflowError failure) {
          recorder.stop();
          handler.facts.addProperty("captureError", failure.toString());
          ExportProgress.problem("NEI handler " + key, failure);
        }
        System.out.println(
          "[BrowserNeiRegistryCapture] " +
            key +
            ": " +
            handler.pages.size() +
            "/" +
            handler.allRecipes
        );
      }
    } finally {
      StillClock.start();
      guiDrawFont.set(null, guiDrawOriginal);
      minecraftFont.set(minecraft, original);
    }
    captured = handlers;
    String images = System.getProperty("nesql.nei.pages");
    if (images != null) {
      BrowserNeiPageImages pictures = new BrowserNeiPageImages(new java.io.File(images));
      for (ICraftingHandler all : lists) {
        Handler handler = handlers.get(key(all));
        if (handler != null) pictures.draw(all, handler.facts, telling(handler));
      }
      pictures.finish();
    }
  }

  /** The first page, the last one and the one with the most on it. */
  private static java.util.Set<Integer> telling(Handler handler) {
    java.util.Set<Integer> indices = new java.util.LinkedHashSet<>();
    int last = Math.min(handler.allRecipes, handler.pages.size()) - 1;
    if (last < 0) return indices;
    indices.add(0);
    if (handler.facts.has("gtRecipeMap")) return indices;
    int fullest = 0;
    int most = -1;
    for (int index = 0; index <= last; index++) {
      Page page = handler.pages.get(index);
      int shown = page.slots.size() + page.texts.size();
      if (shown <= most) continue;
      most = shown;
      fullest = index;
    }
    indices.add(fullest);
    indices.add(last);
    return indices;
  }

  private static void captureHandler(
    ICraftingHandler all,
    Handler handler,
    Recorder recorder,
    boolean skipLookup
  ) throws Exception {
    int count = all.numRecipes();
    handler.allRecipes = count;
    handler.sampleOnly = sampleOnly(all, handler.facts);
    boolean few = handler.sampleOnly && !keepsAllPages(all);
    int limit = Math.min(count, few ? SAMPLE_PAGES : MAX_PAGES_PER_HANDLER);
    if (!captureFurnaceDump(all, handler, recorder)) {
      for (int index = 0; index < limit; index++) handler.pages.add(page(all, index, recorder));
      if (skipLookup) {
        // The previous attempt hung inside this handler's own query.
        handler.facts.addProperty("lookup", "roles");
        ExportProgress.problem(
          "NEI lookup " + key(all),
          new IllegalStateException("Skipped after it stopped responding in the previous attempt")
        );
      } else if (!handler.sampleOnly) nativeLookup(all, handler);
    }
    String type = all.getClass().getName();
    if (type.equals("buildcraft.compat.nei.RecipeHandlerAssemblyTable")) {
      captureFacades(handler, recorder);
    }
    captureSeedQueries(handler);
    if (type.equals("tconstruct.plugins.nei.RecipeHandlerToolMaterials")) {
      captureToolUsages(handler, recorder);
    }
  }

  /**
   * NEI loads its plugins in parallel, so tabs of equal rank swap places from
   * launch to launch. Handlers registered without a plugin always come first.
   * Give the rest one lasting order: by plugin, then as the plugin added them.
   */
  private static void settleOrder(List<? extends IRecipeHandler> handlers) {
    Map<String, List<String>> plugins = new java.util.HashMap<>();
    for (Class<?> plugin : NEIClientConfig.pluginsList)
      plugins.computeIfAbsent(jar(plugin), unused -> new ArrayList<>()).add(plugin.getName());
    for (List<String> names : plugins.values()) java.util.Collections.sort(names);
    plugins.remove(jar(NEIClientConfig.class));
    Map<IRecipeHandler, String> owners = new IdentityHashMap<>();
    for (IRecipeHandler handler : handlers) {
      String owner = "";
      int closest = -1;
      String type = handler.getClass().getName();
      for (String plugin : plugins.getOrDefault(jar(handler.getClass()), new ArrayList<>())) {
        int shared = sharedPackages(plugin, type);
        if (shared <= closest) continue;
        closest = shared;
        owner = plugin;
      }
      owners.put(handler, owner);
    }
    handlers.sort(java.util.Comparator.comparing(owners::get));
  }

  private static String jar(Class<?> type) {
    java.net.URL url = type
      .getClassLoader()
      .getResource(type.getName().replace('.', '/') + ".class");
    if (url == null) throw new IllegalStateException("No jar holds " + type.getName());
    String location = url.toString();
    int entry = location.indexOf("!/");
    return entry < 0 ? "" : location.substring(0, entry);
  }

  private static int sharedPackages(String left, String right) {
    String[] first = left.split("\\.");
    String[] second = right.split("\\.");
    int shared = 0;
    while (shared < Math.min(first.length, second.length) && first[shared].equals(second[shared]))
      shared++;
    return shared;
  }

  /** Some handlers enumerate only their own transfer rectangle, even for the recipe list. */
  static List<ICraftingHandler> recipeLists() {
    Map<String, Handler> handlers = new LinkedHashMap<>();
    register(handlers, GuiCraftingRecipe.serialCraftingHandlers, "crafting", true);
    register(handlers, GuiCraftingRecipe.craftinghandlers, "crafting", false);
    return recipeLists(handlers);
  }

  private static List<ICraftingHandler> recipeLists(Map<String, Handler> handlers) {
    List<ICraftingHandler> lists = new ArrayList<>(GuiCraftingRecipe.getCraftingHandlers("all"));
    java.util.Set<String> listed = new java.util.HashSet<>();
    for (ICraftingHandler list : lists) listed.add(key(list));
    for (Handler registered : handlers.values()) {
      if (!(registered.craftingInstance instanceof ICraftingHandler)) continue;
      ICraftingHandler source = (ICraftingHandler) registered.craftingInstance;
      if (!listed.contains(key(source))) {
        ICraftingHandler older = olderList(source);
        if (older != null) {
          lists.add(older);
          continue;
        }
      }
      String overlay = source.getOverlayIdentifier();
      if (
        !"etfuturum.blastfurnace".equals(overlay) &&
        !"etfuturum.smoker".equals(overlay) &&
        !"mobsinfo.mobhandlerfishing".equals(overlay)
      ) continue;
      if (listed.contains(key(source))) continue;
      ICraftingHandler transfer = source.getRecipeHandler(overlay);
      if (transfer != null && transfer.numRecipes() > 0) lists.add(transfer);
    }
    return lists;
  }

  /** Handlers that learned to answer "all" in 2.9.0. */
  private static ICraftingHandler olderList(ICraftingHandler source) {
    String type = source.getClass().getName();
    if (type.equals("galaxyspace.core.nei.RocketRecipeHandler")) {
      String tier = source.getHandlerId().replaceAll("\\D+", "");
      ICraftingHandler rockets = source.getRecipeHandler("galacticraft.rocketT" + tier);
      return rockets != null && rockets.numRecipes() > 0 ? rockets : null;
    }
    if (!type.equals(BEE_TREE)) return null;
    // Every mutation makes one species, so one drone per species lists them all.
    ICraftingHandler trees = null;
    try {
      for (ItemStack bee : codechicken.nei.ItemList.items) {
        if (
          !"Forestry:beeDroneGE".equals(Item.itemRegistry.getNameForObject(bee.getItem()))
        ) continue;
        ICraftingHandler found = source.getRecipeHandler("item", bee.copy());
        if (found == null || found.numRecipes() == 0) continue;
        if (trees == null) trees = found;
        else pagesOf(trees).addAll(pagesOf(found));
      }
    } catch (Exception failure) {
      ExportProgress.problem("NEI handler " + key(source), failure);
    }
    return trees;
  }

  @SuppressWarnings("unchecked")
  private static List<Object> pagesOf(IRecipeHandler handler) throws Exception {
    return (List<Object>) declared(handler, "arecipes");
  }

  // /recipeid dump supplies Et Futurum's fixed-layout recipes in one pass.
  // Keep the native positions and cycling fuel example from the first page.
  // Re-querying each stack rebuilds the entire furnace list per item.
  private static boolean captureFurnaceDump(
    ICraftingHandler all,
    Handler handler,
    Recorder recorder
  ) {
    String overlay = all.getOverlayIdentifier();
    if (
      !"etfuturum.blastfurnace".equals(overlay) && !"etfuturum.smoker".equals(overlay)
    ) return false;
    if (all.numRecipes() == 0 || all.numRecipes() > MAX_PAGES_PER_HANDLER) return false;
    Class<?> writerClass;
    try {
      // The exporter compiles against an older NEI API than the game ships.
      writerClass = Class.forName("codechicken.nei.recipe.RecipeJsonWriter");
    } catch (ClassNotFoundException missing) {
      // Older NEI versions have no recipe dump; the pages are read one by one instead.
      return false;
    }
    try {
      Page template = page(all, 0, recorder);
      if (
        template.error != null || !template.texts.isEmpty() || template.slots.size() != 3
      ) return false;
      java.io.File file = new java.io.File("dumps/recipes/" + overlay + ".jsonl");
      Object writer = writerClass.getDeclaredConstructor().newInstance();
      java.lang.reflect.Method write = writer
        .getClass()
        .getDeclaredMethod("writeFile", java.io.File.class, List.class, Function.class);
      write.setAccessible(true);
      List<Integer> indices = new ArrayList<>();
      for (int i = 0; i < all.numRecipes(); i++) indices.add(i);
      Function<IRecipeHandler, List<Integer>> select = ignored -> indices;
      write.invoke(writer, file, java.util.Collections.singletonList(all), select);
      List<Page> pages = new ArrayList<>();
      com.google.gson.JsonParser parser = new com.google.gson.JsonParser();
      try (java.io.BufferedReader reader = java.nio.file.Files.newBufferedReader(file.toPath())) {
        String line;
        while ((line = reader.readLine()) != null) {
          JsonObject row = parser.parse(line).getAsJsonObject();
          Page result = new Page();
          result.height = template.height;
          for (int i = 0; i < 2; i++) {
            JsonArray values = row.getAsJsonArray(i == 0 ? "ingredients" : "results");
            if (values.size() != 1) throw new IllegalStateException(
              "Unexpected furnace slot count"
            );
            JsonObject value = values.get(0).getAsJsonObject();
            JsonArray options = value.getAsJsonArray("anyOf");
            if (options == null) {
              options = new JsonArray();
              options.add(value);
            }
            List<ItemStack> items = new ArrayList<>();
            for (com.google.gson.JsonElement option : options) {
              JsonObject data = option.getAsJsonObject();
              data.remove("name");
              data.remove("chance");
              if (value.has("Count")) data.add("Count", value.get("Count"));
              ItemStack stack = codechicken.nei.recipe.StackInfo.loadFromNBT(
                (net.minecraft.nbt.NBTTagCompound) codechicken.nei.util.NBTJson.toNbt(data)
              );
              if (stack == null) throw new IllegalStateException("Unresolved furnace stack");
              items.add(stack);
              (i == 0 ? result.usagesFor : result.recipesFor).put(stackKey(stack), stack);
            }
            Slot slot = template.slots.get(i);
            result.slots.add(
              new Slot(
                slot.role,
                new PositionedStack(items.toArray(new ItemStack[0]), slot.x, slot.y)
              )
            );
          }
          result.slots.add(template.slots.get(2));
          pages.add(result);
        }
      }
      if (pages.size() != indices.size()) throw new IllegalStateException("Incomplete NEI dump");
      handler.pages.addAll(pages);
      handler.facts.addProperty("lookup", "native");
      handler.facts.addProperty("source", "RecipeJsonWriter");
      System.out.println(
        "[BrowserNeiRegistryCapture] RecipeJsonWriter " + overlay + " " + pages.size()
      );
      return true;
    } catch (Exception | LinkageError failure) {
      ExportProgress.problem("NEI recipe dump " + overlay, failure);
      return false;
    }
  }

  // BuildCraft creates the solid and hollow facade pages in loadUsageRecipes.
  // They are absent from the Assembly Table's "all" response.
  @SuppressWarnings("unchecked")
  private static void captureFacades(Handler handler, Recorder recorder) throws Exception {
    // buildcraft-compat 7.1.22 RecipeHandlerAssemblyTable.loadUsageRecipes
    // walks the entire registry for each input. Invert that loop: instantiate
    // its own CachedAssemblyTableRecipe once per valid facade and index the
    // positioned alternatives. The handler's "all" path excludes IFacadeItem.
    Class<?> owner = handler.usageInstance.getClass();
    Class<?> view = Class.forName("buildcraft.api.recipes.IFlexibleRecipeViewable");
    Class<?> facade = Class.forName("buildcraft.api.facades.IFacadeItem");
    Class<?> cached = Class.forName(owner.getName() + "$CachedAssemblyTableRecipe");
    java.lang.reflect.Constructor<?> create = cached.getDeclaredConstructor(owner, view);
    create.setAccessible(true);
    java.lang.reflect.Method valid = Class.forName(
      "buildcraft.compat.nei.NEIIntegrationBC"
    ).getDeclaredMethod("isValid", view);
    valid.setAccessible(true);
    java.lang.reflect.Method output = view.getMethod("getOutput");
    java.lang.reflect.Method generate = cached.getMethod("generatePermutations");
    generate.setAccessible(true);
    Object table = Class.forName("buildcraft.api.recipes.BuildcraftRecipeRegistry")
      .getField("assemblyTable")
      .get(null);
    Object recipes = Class.forName("buildcraft.api.recipes.IAssemblyRecipeManager")
      .getMethod("getRecipes")
      .invoke(table);
    IRecipeHandler scratch = (IRecipeHandler) owner.getDeclaredConstructor().newInstance();
    List<Object> active = (List<Object>) declared(scratch, "arecipes");
    for (Object recipe : (Iterable<?>) recipes) {
      if (!view.isInstance(recipe) || !Boolean.TRUE.equals(valid.invoke(null, recipe))) continue;
      Object raw = output.invoke(recipe);
      if (!(raw instanceof ItemStack) || !facade.isInstance(((ItemStack) raw).getItem())) continue;
      Object instance = create.newInstance(scratch, recipe);
      generate.invoke(instance);
      active.clear();
      active.add(instance);
      Page page = page(scratch, 0, recorder);
      if (page.error != null) throw new IllegalStateException(page.error);
      for (Slot slot : page.slots) {
        for (ItemStack stack : slot.items) {
          if ("input".equals(slot.role)) page.usagesFor.put(stackKey(stack), stack);
          if ("output".equals(slot.role)) page.recipesFor.put(stackKey(stack), stack);
        }
      }
      handler.pages.add(page);
    }
  }

  // Scanning recipes also open from their input seeds. Query the actual
  // handlers so unrelated seeds and unregistered bags don't inherit tabs.
  private static void captureSeedQueries(Handler handler) {
    String map = handler.facts.has("gtRecipeMap")
      ? handler.facts.get("gtRecipeMap").getAsString()
      : "";
    boolean bags = handler.facts
      .get("class")
      .getAsString()
      .equals("eu.usrv.enhancedlootbags.integration.nei.LootBagRecipeHandler");
    if (
      !bags && !map.equals("cropsnh.recipes.cropGeneExtractor") && !map.equals("gt.recipe.scanner")
    ) return;
    if (!(handler.craftingInstance instanceof ICraftingHandler)) return;
    ICraftingHandler source = (ICraftingHandler) handler.craftingInstance;
    for (ItemStack seed : codechicken.nei.ItemList.items) {
      if (
        !"cropsnh:genericSeed".equals(Item.itemRegistry.getNameForObject(seed.getItem()))
      ) continue;
      IRecipeHandler found = source.getRecipeHandler("item", seed.copy());
      if (found == null || found.numRecipes() == 0) continue;
      if (bags) {
        List<ItemStack> inputs = new ArrayList<>();
        for (int i = 0; i < found.numRecipes(); i++) {
          for (PositionedStack input : nonNull(found.getIngredientStacks(i))) {
            if (input.item != null) inputs.add(input.item.copy());
          }
        }
        handler.seedBags.put(seed.copy(), inputs);
      } else if (handler.usageInstance instanceof codechicken.nei.recipe.IUsageHandler) {
        IRecipeHandler usages = (
          (codechicken.nei.recipe.IUsageHandler) handler.usageInstance
        ).getUsageHandler("item", seed.copy());
        if (
          usages != null && usages.numRecipes() == found.numRecipes()
        ) handler.seedRecipeInputs.add(seed.copy());
      }
    }
    System.out.println(
      "[BrowserNeiRegistryCapture] seed queries " +
        map +
        ": " +
        handler.seedRecipeInputs.size() +
        " machine, " +
        handler.seedBags.size() +
        " bag"
    );
  }

  // Tinkers' Tool Materials creates two pages for the actual tool part or
  // material queried. The stacks shown by "all" are only representatives, one
  // per material and a different one at each launch. Some are bare part chunks,
  // which NEI does not list. Those pages only repeat the real chunk's.
  private static void captureToolUsages(Handler handler, Recorder recorder) {
    if (!(handler.usageInstance instanceof codechicken.nei.recipe.IUsageHandler)) return;
    codechicken.nei.recipe.IUsageHandler source =
      (codechicken.nei.recipe.IUsageHandler) handler.usageInstance;
    handler.pages.removeIf(page -> !page.shows(panel));
    java.util.Set<String> indexed = new java.util.HashSet<>();
    for (Page page : handler.pages) indexed.addAll(page.usagesFor.keySet());
    for (ItemStack stack : codechicken.nei.ItemList.items) {
      String id = stackKey(stack);
      ExportProgress.tick();
      if (!indexed.add(id)) continue;
      IRecipeHandler matched = source.getUsageHandler("item", stack.copy());
      if (matched == null) continue;
      for (int index = 0; index < matched.numRecipes(); index++) {
        Page page = page(matched, index, recorder);
        page.usagesFor.put(id, stack.copy());
        handler.pages.add(page);
      }
    }
  }

  private static void register(
    Map<String, Handler> handlers,
    List<? extends IRecipeHandler> list,
    String direction,
    boolean serial
  ) {
    int index = 0;
    for (IRecipeHandler handler : list) {
      String key = key(handler);
      Handler existing = handlers.get(key);
      if (existing == null) {
        JsonObject facts = facts(handler);
        ItemStack icon = null;
        List<PositionedStack> catalysts = new ArrayList<>();
        try {
          HandlerInfo info = GuiRecipeTab.getHandlerInfo(handler);
          icon = info.getItemStack() == null ? null : info.getItemStack().copy();
        } catch (Throwable ignored) {}
        try {
          catalysts.addAll(RecipeCatalysts.getRecipeCatalysts(handler));
        } catch (Throwable ignored) {}
        existing = new Handler(facts, icon, catalysts);
        handlers.put(key, existing);
      }
      if ("crafting".equals(direction)) existing.craftingInstance = handler;
      else existing.usageInstance = handler;
      existing.facts.addProperty(direction + "Index", index++);
      existing.facts.addProperty(direction + "Serial", serial);
    }
  }

  /**
   * NEI keys handlers by object; class + overlay ID + tab name is stable across runs.
   * Before 2.9.0, GalaxySpace's rocket tabs shared all three and differed in handler ID.
   */
  private static String key(IRecipeHandler handler) {
    String overlay = handler.getOverlayIdentifier();
    return (
      handler.getClass().getName() +
      "|" +
      (overlay == null ? safe(handler::getHandlerId) : overlay) +
      "|" +
      safe(handler::getRecipeTabName)
    );
  }

  private static boolean keepsAllPages(IRecipeHandler handler) {
    if (SAMPLE_ONLY_DIAGRAMS[0].equals(handler.getOverlayIdentifier())) return true;
    String type = handler.getClass().getName();
    if (!SAMPLE_ONLY_CLASSES.contains(type)) return false;
    for (String prefix : ALL_PAGES_PACKAGES) if (type.startsWith(prefix)) return true;
    return false;
  }

  private static boolean sampleOnly(IRecipeHandler handler, JsonObject facts) {
    if (facts.has("gtRecipeMap")) return true;
    if (SAMPLE_ONLY_CLASSES.contains(handler.getClass().getName())) return true;
    String overlay = handler.getOverlayIdentifier();
    for (String diagram : SAMPLE_ONLY_DIAGRAMS)
      if (diagram.equals(overlay) || diagram.equals(handler.getHandlerId())) return true;
    return false;
  }

  private static JsonObject facts(IRecipeHandler handler) {
    JsonObject entry = new JsonObject();
    String overlay = handler.getOverlayIdentifier();
    entry.addProperty("class", handler.getClass().getName());
    entry.addProperty("handlerId", safe(handler::getHandlerId));
    entry.addProperty("overlayIdentifier", overlay);
    entry.addProperty("orderKey", safe(() -> NEIClientConfig.HANDLER_ID_FUNCTION.apply(handler)));
    entry.addProperty("recipeName", safe(handler::getRecipeName));
    entry.addProperty("tabName", safe(handler::getRecipeTabName));
    entry.addProperty("order", NEIClientConfig.getHandlerOrder(handler));
    entry.addProperty(
      "hidden",
      NEIClientConfig.hiddenHandlers.contains(handler.getHandlerId()) ||
        (overlay != null && NEIClientConfig.hiddenHandlers.contains(overlay))
    );
    try {
      HandlerInfo info = GuiRecipeTab.getHandlerInfo(handler);
      entry.addProperty("handlerName", info.getHandlerName());
      entry.addProperty("modName", info.getModName());
      entry.addProperty("width", info.getWidth());
      entry.addProperty("height", info.getHeight());
      entry.addProperty("yShift", info.getYShift());
      entry.addProperty("maxRecipesPerPage", info.getMaxRecipesPerPage());
      if (info.getImage() != null) entry.add("iconImage", reflect(info.getImage()));
    } catch (Throwable error) {
      entry.addProperty("handlerInfoError", error.toString());
    }
    if (handler instanceof TemplateRecipeHandler) {
      TemplateRecipeHandler template = (TemplateRecipeHandler) handler;
      entry.addProperty("guiTexture", safe(template::getGuiTexture));
      entry.addProperty("recipesPerPage", template.recipiesPerPage());
    }
    entry.addProperty("drawBackgroundOwner", owner(handler, "drawBackground"));
    entry.addProperty("drawExtrasOwner", owner(handler, "drawExtras"));
    entry.addProperty("drawForegroundOwner", owner(handler, "drawForeground"));
    // GT category handlers carry their RecipeCategory; record the link to the map.
    try {
      Object category = declared(handler, "recipeCategory");
      if (category != null) {
        entry.addProperty(
          "gtCategory",
          (String) category.getClass().getField("unlocalizedName").get(category)
        );
        Object map = category.getClass().getField("recipeMap").get(category);
        entry.addProperty(
          "gtRecipeMap",
          (String) map.getClass().getField("unlocalizedName").get(map)
        );
      }
    } catch (Throwable ignored) {}
    return entry;
  }

  private static Page page(IRecipeHandler handler, int index, Recorder recorder) {
    ExportProgress.tick();
    Page page = new Page();
    try {
      page.height = handler.getRecipeHeight(index);
      List<PositionedStack> ingredients = handler.getIngredientStacks(index);
      List<PositionedStack> others = handler.getOtherStacks(index);
      PositionedStack result = handler.getResultStack(index);
      for (PositionedStack stack : nonNull(ingredients)) page.slots.add(new Slot("input", stack));
      // IRecipeHandler.getResultStacks: the result, or every other stack when there is none.
      if (result != null) page.slots.add(new Slot("output", result));
      for (PositionedStack stack : nonNull(others))
        page.slots.add(new Slot(result == null ? "output" : "auxiliary", stack));
      recorder.start(page.texts);
      try {
        handler.drawForeground(index);
      } finally {
        recorder.stop();
      }
      if (handler.getClass().getName().equals(BEE_TREE)) treeLines(handler, index, page.lines);
      drawnByHandler(handler, index, page);
    } catch (Throwable error) {
      page.error = error.toString();
    }
    return page;
  }

  /** The tree draws its connections as plain GL lines, which leave nothing to record. */
  private static void treeLines(IRecipeHandler handler, int index, List<Line> lines)
    throws Exception {
    Object tree = ((List<?>) declared(handler, "arecipes")).get(index);
    for (Object node : (List<?>) tree
      .getClass()
      .getMethod("getMutationNodesToRender")
      .invoke(tree)) {
      if (!node.getClass().getName().endsWith("$LineNode")) continue;
      double[] points = new double[4];
      String[] names = { "lx", "ly", "hx", "hy" };
      for (int i = 0; i < names.length; i++) points[i] = (
        (Number) declared(node, names[i])
      ).doubleValue();
      lines.add(new Line(points, (java.awt.Color) declared(node, "color")));
    }
    if (lines.isEmpty()) throw new IllegalStateException("The bee breeding tree has no lines");
  }

  /**
   * Tanks, power bars and icons that a handler draws itself. NEI's own slot
   * lists do not mention them, so a page without this would lose its fluids.
   */
  private static void drawnByHandler(IRecipeHandler handler, int index, Page page)
    throws Exception {
    if (!(handler instanceof TemplateRecipeHandler)) return;
    List<?> recipes = ((TemplateRecipeHandler) handler).arecipes;
    // Multiblock previews keep their list elsewhere and draw a 3D structure.
    if (index >= recipes.size()) return;
    Object recipe = recipes.get(index);
    String type = handler.getClass().getName();
    if (hasMethod(recipe, "getFluidTanks")) {
      // Forestry, Binnie, NEIIntegration and BuildCraft Compat share this helper by copy.
      List<?> tanks = (List<?>) call(recipe, "getFluidTanks");
      if (tanks != null) for (Object tank : tanks) {
        if (tank == null) continue;
        java.awt.Rectangle bounds = (java.awt.Rectangle) declared(tank, "position");
        if (type.startsWith("tconstruct.plugins.nei.")) {
          // Until TConstruct 1.14.123. Later versions list their tanks as NEI slots.
          FluidStack fluid = (FluidStack) declared(tank, "fluid");
          if (fluid == null || fluid.getFluid() == null) continue;
          int capacity = ((Number) declared(tank, "capacity")).intValue();
          Slot slot = new Slot(
            bounds.x + bounds.width / 2 < 83 ? "input" : "output",
            bounds,
            fluid.amount < capacity ? capacity : 0
          );
          hold(slot, fluid);
          page.slots.add(slot);
          continue;
        }
        Object several = declared(tank, "tanks");
        Object[] held =
          several instanceof Object[]
            ? (Object[]) several
            : new Object[] { declared(tank, "tank") };
        Slot slot = null;
        for (Object entry : held) {
          if (entry == null) continue;
          net.minecraftforge.fluids.FluidTank contents =
            (net.minecraftforge.fluids.FluidTank) entry;
          if (slot == null) slot = new Slot(
            tankRole(handler, bounds),
            bounds,
            contents.getCapacity()
          );
          hold(slot, contents.getFluid());
        }
        if (slot != null && !slot.fluids.isEmpty()) page.slots.add(slot);
      }
    } else if (type.equals("crazypants.enderio.nei.VatRecipeHandler")) {
      // VatRecipeHandler.drawExtras: renderGuiTank(fluid, 8000, amount, bounds)
      Object[][] tanks = {
        { "input", "inTankBounds", "inFluid", "getInputFluidAmount" },
        { "output", "outTankBounds", "result", "getResultFluidAmount" },
      };
      for (Object[] tank : tanks) {
        Slot slot = new Slot(
          (String) tank[0],
          (java.awt.Rectangle) declared(handler, (String) tank[1]),
          8000
        );
        FluidStack fluid = (FluidStack) declared(recipe, (String) tank[2]);
        if (fluid == null) continue;
        fluid = fluid.copy();
        fluid.amount = ((Number) call(recipe, (String) tank[3])).intValue();
        hold(slot, fluid);
        page.slots.add(slot);
      }
    } else if (type.startsWith("net.bdew.gendustry.nei.") && hasMethod(recipe, "components")) {
      int left = ((Number) call(handler, "offX")).intValue();
      int top = ((Number) call(handler, "offY")).intValue();
      // The producers fill a tank; the Mutatron and the Replicator drain theirs.
      String role = type.matches(".*\\.(MutagenProducer|Liquifier|Extractor)Handler")
        ? "output"
        : "input";
      Object components = call(recipe, "components");
      int size = ((Number) call(components, "size")).intValue();
      for (int i = 0; i < size; i++) {
        Object component = components
          .getClass()
          .getMethod("apply", int.class)
          .invoke(components, i);
        Object rect = call(component, "rect");
        java.awt.Rectangle bounds = new java.awt.Rectangle(
          ((Number) call(rect, "x")).intValue() - left,
          ((Number) call(rect, "y")).intValue() - top,
          ((Number) call(rect, "w")).intValue(),
          ((Number) call(rect, "h")).intValue()
        );
        float capacity = ((Number) declared(component, "capacity")).floatValue();
        if (component.getClass().getName().endsWith(".FluidComponent")) {
          Slot slot = new Slot(role, bounds, (int) capacity);
          hold(slot, (FluidStack) declared(component, "fStack"));
          page.slots.add(slot);
        } else {
          float power = ((Number) declared(component, "power")).floatValue();
          Object note = call(component, "getTooltip");
          page.gauges.add(
            new Gauge(
              bounds,
              Math.max(0, Math.min(1, power / capacity)),
              (String) note.getClass().getMethod("mkString", String.class).invoke(note, "\n")
            )
          );
        }
      }
    }
    if (declared(recipe, "prereqs") instanceof List) {
      // TemplateThaumHandler.drawForeground: one 0.8-scale icon per research
      ItemStack book = new ItemStack(
        (Item) Item.itemRegistry.getObject("Thaumcraft:ItemThaumonomicon")
      );
      int row = 0;
      for (Object research : (List<?>) declared(recipe, "prereqs")) {
        Object texture = declared(research, "icon");
        page.icons.add(
          new Icon(
            book,
            texture == null ? null : texture.toString(),
            0,
            12 + 13 * row++,
            12.8f,
            hover(research)
          )
        );
      }
    }
    if (type.equals("WayofTime.alchemicalWizardry.client.nei.NEIBindingRitualHandler")) {
      Object ritual = declared(recipe, "ritualInfo");
      Object reagent = declared(recipe, "reagentInfo");
      if (ritual != null) page.icons.add(
        new Icon((ItemStack) declared(ritual, "crystal"), null, 0, 0, 16, hover(ritual))
      );
      if (reagent != null) page.icons.add(
        new Icon((ItemStack) declared(reagent, "item"), null, 150, 0, 16, hover(reagent))
      );
    }
  }

  private static void hold(Slot slot, FluidStack fluid) {
    if (fluid == null || fluid.getFluid() == null) return;
    slot.total++;
    if (slot.fluids.size() < MAX_ALTERNATIVES) slot.fluids.add(fluid.copy());
  }

  /**
   * A handler that only answers fluid usages drains its tanks, one that only
   * answers fluid recipes fills them. The few that do both draw the input left.
   */
  private static String tankRole(IRecipeHandler handler, java.awt.Rectangle bounds) {
    boolean uses = answers(handler, "loadUsageRecipes");
    boolean makes = answers(handler, "loadCraftingRecipes");
    if (uses != makes) return uses ? "input" : "output";
    return bounds.x + bounds.width / 2 < 83 ? "input" : "output";
  }

  private static boolean answers(IRecipeHandler handler, String query) {
    try {
      handler.getClass().getDeclaredMethod(query, FluidStack.class);
      return true;
    } catch (NoSuchMethodException inherited) {
      return false;
    }
  }

  /** The tooltip without the colors that tell what this player has researched. */
  private static List<String> hover(Object icon) throws Exception {
    List<String> lines = new ArrayList<>();
    Method method = icon.getClass().getMethod("onHover", List.class);
    method.setAccessible(true);
    method.invoke(icon, lines);
    List<String> notes = new ArrayList<>();
    for (String line : lines) notes.add(line.replaceAll("\u00a7[ac]", ""));
    return notes;
  }

  /**
   * Ask the handler itself which stacks reach each page: NEI's Recipes view
   * calls {@code ICraftingHandler.getRecipeHandler("item", stack)} and its
   * Usages view {@code IUsageHandler.getUsageHandler("item", stack)}.
   *
   * <p>Results are matched to the "all" pages by slot layout (role and
   * position) and items. A lookup narrows matching slots to the queried item
   * ({@code CachedRecipe.setIngredientPermutation} keeps the page's stack but
   * applies the query's damage and NBT), so each queried slot must be a subset
   * of the page's slot by exact stack, by item and damage, or by a wildcard
   * damage on the page.
   *
   * <p>Large handlers are first asked about {@link #LOOKUP_SAMPLE} stacks spread
   * over the whole list. When every answer is exactly the pages that show the
   * stack in that role, the remaining stacks follow the same rule. One
   * different answer means every stack is asked. Each view is judged on its own:
   * facades follow the rule as ingredients, and asking builds all pages again.
   * Until an answer has shown pages, stacks that are on a page are still asked:
   * the smelting example on every Fuel page leads to none of them.
   *
   * <p>Handlers that exceed the budget fall back to slot
   * roles, recorded as {@code lookup: "roles"} so the difference stays visible.
   */
  private static void nativeLookup(IRecipeHandler all, Handler handler) {
    // Et Futurum rebuilds the furnace list on each item query.
    boolean furnace = all instanceof codechicken.nei.recipe.FurnaceRecipeHandler;
    long deadline = System.nanoTime() + LOOKUP_BUDGET_NANOS * (furnace ? 3 : 1);
    Map<String, Layout> byLayout = new java.util.HashMap<>();
    Map<String, ItemStack> stacks = new LinkedHashMap<>();
    for (int index = 0; index < handler.pages.size(); index++) {
      Signature signature = new Signature(all, index, handler.pages.get(index));
      byLayout.computeIfAbsent(signature.layout, ignored -> new Layout()).add(signature);
      for (Slot slot : handler.pages.get(index).slots)
        for (ItemStack item : slot.items) stacks.putIfAbsent(stackKey(item), item);
    }
    Map<String, java.util.Set<Page>> made = new java.util.HashMap<>();
    Map<String, java.util.Set<Page>> used = new java.util.HashMap<>();
    for (Page page : handler.pages)
      for (Slot slot : page.slots) {
        Map<String, java.util.Set<Page>> shown = "input".equals(slot.role)
          ? used
          : "output".equals(slot.role)
            ? made
            : null;
        if (shown != null) for (ItemStack item : slot.items)
          shown.computeIfAbsent(stackKey(item), ignored -> new java.util.HashSet<>()).add(page);
      }
    List<Map.Entry<String, ItemStack>> entries = new ArrayList<>(stacks.entrySet());
    boolean sampling = entries.size() > LOOKUP_SAMPLE * 2;
    if (sampling) {
      List<Map.Entry<String, ItemStack>> first = new ArrayList<>();
      List<Map.Entry<String, ItemStack>> rest = new ArrayList<>();
      int stride = entries.size() / LOOKUP_SAMPLE;
      for (int index = 0; index < entries.size(); index++) (index % stride == 0 ? first : rest).add(
        entries.get(index)
      );
      int sampled = first.size();
      first.addAll(rest);
      entries = first;
      handler.facts.addProperty("lookupSample", sampled);
    }
    int sampleSize = sampling ? handler.facts.get("lookupSample").getAsInt() : 0;
    boolean recipesFollow = sampling;
    boolean usagesFollow = sampling;
    boolean recipesSeen = false;
    boolean usagesSeen = false;
    int unmatched = 0;
    int queries = 0;
    try {
      for (Map.Entry<String, ItemStack> entry : entries) {
        if (System.nanoTime() > deadline) throw new IllegalStateException("lookup budget exceeded");
        ExportProgress.tick();
        String stack = entry.getKey();
        java.util.Set<Page> makes = made.getOrDefault(stack, java.util.Collections.emptySet());
        java.util.Set<Page> uses = used.getOrDefault(stack, java.util.Collections.emptySet());
        boolean sampled = queries++ < sampleSize;
        if (handler.craftingInstance instanceof ICraftingHandler) {
          if (recipesFollow && !sampled && (recipesSeen || makes.isEmpty())) {
            for (Page page : makes) page.recipesFor.putIfAbsent(stack, entry.getValue());
          } else {
            IRecipeHandler result = ((ICraftingHandler) handler.craftingInstance).getRecipeHandler(
              "item",
              entry.getValue().copy()
            );
            java.util.Set<Page> found = new java.util.HashSet<>();
            int unknown = assign(result, byLayout, entry, true, deadline, found);
            unmatched += unknown;
            boolean follows = unknown == 0 && found.equals(makes);
            recipesSeen |= follows && !found.isEmpty();
            if (sampled) recipesFollow &= follows;
          }
        }
        if (handler.usageInstance instanceof codechicken.nei.recipe.IUsageHandler) {
          if (usagesFollow && !sampled && (usagesSeen || uses.isEmpty())) {
            for (Page page : uses) page.usagesFor.putIfAbsent(stack, entry.getValue());
          } else {
            IRecipeHandler result = (
              (codechicken.nei.recipe.IUsageHandler) handler.usageInstance
            ).getUsageHandler("item", entry.getValue().copy());
            java.util.Set<Page> found = new java.util.HashSet<>();
            int unknown = assign(result, byLayout, entry, false, deadline, found);
            unmatched += unknown;
            boolean follows = unknown == 0 && found.equals(uses);
            usagesSeen |= follows && !found.isEmpty();
            if (sampled) usagesFollow &= follows;
          }
        }
      }
      handler.facts.addProperty("lookup", "native");
      if (unmatched > 0 && !used.isEmpty() && !anyLeadsToItsPage(used)) ExportProgress.problem(
        "NEI lookup " + key(all),
        new IllegalStateException(
          "no ingredient leads to its page, " + unmatched + " answers unmatched"
        )
      );
    } catch (Throwable error) {
      for (Page page : handler.pages) {
        page.recipesFor.clear();
        page.usagesFor.clear();
      }
      handler.facts.addProperty("lookup", "roles");
      handler.facts.addProperty("lookupError", error.toString());
      ExportProgress.problem("NEI lookup " + key(all), error);
    }
    handler.facts.addProperty("lookupQueries", queries);
    if (recipesFollow) handler.facts.addProperty("lookupSampledRecipes", true);
    if (usagesFollow) handler.facts.addProperty("lookupSampledUsages", true);
    handler.facts.addProperty("lookupUnmatched", unmatched);
  }

  private static boolean anyLeadsToItsPage(Map<String, java.util.Set<Page>> used) {
    for (Map.Entry<String, java.util.Set<Page>> entry : used.entrySet())
      for (Page page : entry.getValue())
        if (page.usagesFor.containsKey(entry.getKey())) return true;
    return false;
  }

  private static int assign(
    IRecipeHandler result,
    Map<String, Layout> byLayout,
    Map.Entry<String, ItemStack> stack,
    boolean recipes,
    long deadline,
    java.util.Set<Page> assigned
  ) {
    if (result == null) return 0;
    int unmatched = 0;
    for (int index = 0; index < result.numRecipes(); index++) {
      if (System.nanoTime() > deadline) throw new IllegalStateException("lookup budget exceeded");
      Signature query = new Signature(result, index, null);
      Layout layout = byLayout.get(query.layout);
      boolean onlyExactNbt = result.getClass().getName().startsWith("net.bdew.gendustry.nei.");
      boolean found = false;
      // Some handlers show another fuel each time, so without a full match only
      // the ingredients and the result count. Bees and aspects differ only in their
      // NBT, so other NBT counts only when no page has the same.
      for (
        int attempt = 0;
        layout != null && attempt < 4 && !found;
        attempt++
      ) for (Signature candidate : layout.candidates(query, attempt < 2)) {
        boolean exactNbt = attempt % 2 == 0;
        if (!exactNbt && onlyExactNbt) break;
        if (!query.within(candidate, exactNbt, attempt < 2)) continue;
        found = true;
        assigned.add(candidate.page);
        (recipes ? candidate.page.recipesFor : candidate.page.usagesFor).putIfAbsent(
          stack.getKey(),
          stack.getValue()
        );
      }
      if (!found) unmatched++;
    }
    return unmatched;
  }

  /** The pages with one slot layout, and which of them have an item in a slot. */
  private static final class Layout {

    private final List<Signature> pages = new ArrayList<>();
    private final List<Map<String, List<Signature>>> bySlot = new ArrayList<>();

    void add(Signature page) {
      pages.add(page);
      for (int slot = 0; slot < page.slotKeys.size(); slot++) {
        if (bySlot.size() == slot) bySlot.add(new java.util.HashMap<>());
        java.util.Set<String> names = new java.util.HashSet<>();
        for (String key : page.slotKeys.get(slot)) names.add(name(key));
        for (String name : names)
          bySlot
            .get(slot)
            .computeIfAbsent(name, ignored -> new ArrayList<>())
            .add(page);
      }
    }

    /** The pages that a query can fit, by the slot whose item the fewest pages have. */
    List<Signature> candidates(Signature query, boolean withOthers) {
      List<Signature> fewest = pages;
      for (int slot = 0; slot < query.slotKeys.size(); slot++) {
        String[] keys = query.slotKeys.get(slot);
        if (keys.length == 0 || (!withOthers && query.others.get(slot))) continue;
        List<Signature> found = bySlot
          .get(slot)
          .getOrDefault(name(keys[0]), java.util.Collections.emptyList());
        if (found.size() < fewest.size()) fewest = found;
      }
      return fewest;
    }

    private static String name(String key) {
      return key.substring(0, Signature.nameEnd(key));
    }
  }

  /** A recipe's slot layout and per-slot items, independent of the render cycle. */
  private static final class Signature {

    final String layout;
    final Page page;
    final List<String[]> slotKeys = new ArrayList<>();
    /** Whether a slot is neither an ingredient nor the result. */
    final List<Boolean> others = new ArrayList<>();
    final List<java.util.Set<String>> exact = new ArrayList<>();
    final List<java.util.Set<String>> damage = new ArrayList<>();
    final List<java.util.Set<String>> wildcard = new ArrayList<>();
    final Integer[] order;

    Signature(IRecipeHandler handler, int index, Page page) {
      this.page = page;
      StringBuilder layout = new StringBuilder();
      try {
        // CachedFuelRecipe cycles an unrelated smelting example on a timer.
        // Only getOtherStacks identifies the fuel returned by loadUsageRecipes.
        if (!(handler instanceof codechicken.nei.recipe.FuelRecipeHandler)) {
          for (PositionedStack stack : nonNull(handler.getIngredientStacks(index)))
            add(layout, 'i', stack);
          PositionedStack result = handler.getResultStack(index);
          if (result != null) {
            add(layout, 'r', result);
            if (
              handler instanceof codechicken.nei.recipe.FurnaceRecipeHandler && result.item != null
            ) layout.append(Item.itemRegistry.getNameForObject(result.item.getItem()));
          }
        }
        // Smelting, Blasting and Smoking instead cycle the fuel under a fixed recipe.
        if (
          !(handler instanceof codechicken.nei.recipe.FurnaceRecipeHandler) ||
          handler instanceof codechicken.nei.recipe.FuelRecipeHandler
        ) {
          for (PositionedStack stack : nonNull(handler.getOtherStacks(index)))
            add(layout, 'o', stack);
        }
      } catch (Throwable error) {
        layout.append("!error");
      }
      this.layout = layout.toString();
      order = new Integer[slotKeys.size()];
      for (int slot = 0; slot < order.length; slot++) order[slot] = slot;
      // Check the narrowest slots first: a narrowed query fails fast.
      java.util.Arrays.sort(
        order,
        (left, right) -> slotKeys.get(left).length - slotKeys.get(right).length
      );
    }

    private void add(StringBuilder layout, char role, PositionedStack stack) {
      layout.append(role).append(stack.relx).append(',').append(stack.rely).append(';');
      List<String> keys = new ArrayList<>();
      java.util.Set<String> exactKeys = new java.util.HashSet<>();
      java.util.Set<String> damageKeys = new java.util.HashSet<>();
      java.util.Set<String> wildcardKeys = new java.util.HashSet<>();
      if (stack.items != null) for (ItemStack item : stack.items) {
        if (item == null || item.getItem() == null) continue;
        String name = String.valueOf(Item.itemRegistry.getNameForObject(item.getItem()));
        String key = stackKey(item);
        keys.add(key);
        exactKeys.add(key);
        damageKeys.add(name + ":" + item.getItemDamage());
        if (
          item.getItemDamage() == net.minecraftforge.oredict.OreDictionary.WILDCARD_VALUE
        ) wildcardKeys.add(name);
      }
      slotKeys.add(keys.toArray(new String[0]));
      others.add(role == 'o');
      exact.add(exactKeys);
      damage.add(damageKeys);
      wildcard.add(wildcardKeys);
    }

    /** True when every slot of this (query) recipe fits inside the page's slot. */
    boolean within(Signature page, boolean exactNbt, boolean withOthers) {
      if (!withOthers && !others.contains(false)) return false;
      for (int slot : order) {
        if (!withOthers && others.get(slot)) continue;
        String[] keys = slotKeys.get(slot);
        if (keys.length > page.slotKeys.get(slot).length) return false;
        for (String key : keys) {
          if (page.exact.get(slot).contains(key)) continue;
          if (exactNbt) return false;
          int nbt = key.indexOf(':', key.lastIndexOf(':') > 0 ? nameEnd(key) + 1 : 0);
          String nameDamage = nbt > 0 ? key.substring(0, nbt) : key;
          if (page.damage.get(slot).contains(nameDamage)) continue;
          if (
            page.wildcard.get(slot).contains(nameDamage.substring(0, nameEnd(nameDamage)))
          ) continue;
          return false;
        }
      }
      return true;
    }

    /** End of the registry name in "name:damage[:nbt]"; registry names hold one colon. */
    private static int nameEnd(String key) {
      int modColon = key.indexOf(':');
      int damageColon = key.indexOf(':', modColon + 1);
      return damageColon < 0 ? key.length() : damageColon;
    }
  }

  private static String stackKey(ItemStack stack) {
    return (
      Item.itemRegistry.getNameForObject(stack.getItem()) +
      ":" +
      stack.getItemDamage() +
      (stack.hasTagCompound() ? ":" + stack.getTagCompound().hashCode() : "")
    );
  }

  private static List<PositionedStack> nonNull(List<PositionedStack> stacks) {
    List<PositionedStack> out = new ArrayList<>();
    if (stacks != null) for (PositionedStack stack : stacks) if (stack != null) out.add(stack);
    return out;
  }

  /** Records strings drawn through the vanilla font renderer during a handler's drawForeground. */
  private static final class Recorder extends FontRenderer {

    private final FontRenderer delegate;
    private final java.nio.FloatBuffer matrix = org.lwjgl.BufferUtils.createFloatBuffer(16);
    private final float[] origin = new float[16];
    private List<Text> target;

    Recorder(Minecraft minecraft, FontRenderer delegate) {
      super(
        minecraft.gameSettings,
        new ResourceLocation("textures/font/ascii.png"),
        minecraft.getTextureManager(),
        false
      );
      this.delegate = delegate;
      LetterWidths.share(this);
      if (delegate.getStringWidth("Width") <= 0) throw new IllegalStateException(
        "The game measures text as 0 wide"
      );
    }

    void start(List<Text> texts) {
      target = texts;
      readMatrix().get(origin);
    }

    void stop() {
      target = null;
      setUnicodeFlag(false);
    }

    private java.nio.FloatBuffer readMatrix() {
      matrix.clear();
      org.lwjgl.opengl.GL11.glGetFloat(org.lwjgl.opengl.GL11.GL_MODELVIEW_MATRIX, matrix);
      matrix.rewind();
      return matrix;
    }

    // Handlers switch to the narrow font on Minecraft's own renderer, which this one replaces.
    @Override
    public void setUnicodeFlag(boolean unicode) {
      super.setUnicodeFlag(unicode);
      if (delegate != null) delegate.setUnicodeFlag(unicode);
    }

    @Override
    public int drawString(String text, int x, int y, int color, boolean shadow) {
      if (target != null && text != null && !text.isEmpty()) {
        // Labels are often drawn at 0,0 after moving and scaling the matrix.
        java.nio.FloatBuffer now = readMatrix();
        float scale = now.get(0) / origin[0];
        target.add(
          new Text(
            text,
            (now.get(0) * x + now.get(12) - origin[12]) / origin[0],
            (now.get(5) * y + now.get(13) - origin[13]) / origin[5],
            color,
            shadow,
            scale,
            getUnicodeFlag()
          )
        );
      }
      return x + delegate.getStringWidth(text);
    }

    @Override
    public int drawStringWithShadow(String text, int x, int y, int color) {
      return drawString(text, x, y, color, true);
    }

    @Override
    public int drawString(String text, int x, int y, int color) {
      return drawString(text, x, y, color, false);
    }

    @Override
    public void drawSplitString(String text, int x, int y, int width, int color) {
      for (Object line : delegate.listFormattedStringToWidth(text, width)) {
        drawString(String.valueOf(line), x, y, color, false);
        y += delegate.FONT_HEIGHT;
      }
    }

    @Override
    public int getStringWidth(String text) {
      return delegate.getStringWidth(text);
    }

    @Override
    public int getCharWidth(char character) {
      return delegate.getCharWidth(character);
    }

    @Override
    public String trimStringToWidth(String text, int width) {
      return delegate.trimStringToWidth(text, width);
    }

    @Override
    public String trimStringToWidth(String text, int width, boolean reverse) {
      return delegate.trimStringToWidth(text, width, reverse);
    }

    @Override
    @SuppressWarnings("rawtypes")
    public List listFormattedStringToWidth(String text, int width) {
      return delegate.listFormattedStringToWidth(text, width);
    }

    @Override
    public int splitStringWidth(String text, int width) {
      return delegate.splitStringWidth(text, width);
    }
  }

  // ------------------------------------------------------------ export

  /** Runs on the exporter thread; retains every referenced stack through the sink. */
  public static JsonObject export(
    Function<ItemStack, String> retain,
    Function<FluidStack, String> retainFluid
  ) throws Exception {
    if (captured == null) throw new IllegalStateException(
      "NEI registry was not captured on the client thread"
    );
    JsonObject root = new JsonObject();
    root.addProperty("schemaVersion", 1);
    JsonObject config = new JsonObject();
    config.addProperty("jeiStyleRecipeCatalysts", NEIClientConfig.getJEIStyleRecipeCatalysts());
    root.add("config", config);
    JsonArray handlers = new JsonArray();
    for (Handler handler : captured.values()) {
      JsonObject entry = handler.facts;
      entry.addProperty("allRecipes", handler.allRecipes);
      entry.addProperty("sampleOnly", handler.sampleOnly);
      if (!handler.seedRecipeInputs.isEmpty()) {
        JsonArray seeds = new JsonArray();
        for (ItemStack seed : handler.seedRecipeInputs)
          seeds.add(new com.google.gson.JsonPrimitive(retain.apply(seed)));
        entry.add("seedRecipeInputs", seeds);
      }
      if (!handler.seedBags.isEmpty()) {
        JsonObject seedBags = new JsonObject();
        for (Map.Entry<ItemStack, List<ItemStack>> pair : handler.seedBags.entrySet()) {
          JsonArray inputs = new JsonArray();
          for (ItemStack bag : pair.getValue())
            inputs.add(new com.google.gson.JsonPrimitive(retain.apply(bag)));
          seedBags.add(retain.apply(pair.getKey()), inputs);
        }
        entry.add("seedBags", seedBags);
      }
      if (handler.icon != null) entry.add("icon", alternative(handler.icon, retain, retainFluid));
      JsonArray catalysts = new JsonArray();
      for (PositionedStack catalyst : handler.catalysts) {
        if (catalyst.items == null) continue;
        for (ItemStack item : catalyst.items) {
          if (item != null && item.getItem() != null) catalysts.add(
            alternative(item, retain, retainFluid)
          );
        }
      }
      entry.add("catalysts", catalysts);
      JsonArray pages = new JsonArray();
      for (Page page : handler.pages) pages.add(page(page, retain, retainFluid));
      entry.add("pages", pages);
      handlers.add(entry);
    }
    root.add("handlers", handlers);
    JsonArray unlistedGoods = new JsonArray();
    for (String id : unlisted) unlistedGoods.add(new com.google.gson.JsonPrimitive(id));
    root.add("unlistedGoods", unlistedGoods);
    root.add("itemSubtypes", itemTypes(Item::getHasSubtypes));
    root.add("itemBlocks", itemTypes(BrowserNeiRegistryCapture::isBlock));
    root.add("gtRecipeCategories", gtRecipeCategories(retain, retainFluid));
    return root;
  }

  /** Whether the game has a block for an item type. Doors, signs and seeds only place one. */
  private static boolean isBlock(Item item) {
    Block block = Block.getBlockFromItem(item);
    return block != null && block != Blocks.air;
  }

  /** The sorted names of the item types that pass one of the game's own tests. */
  private static JsonArray itemTypes(Predicate<Item> test) {
    java.util.TreeSet<String> names = new java.util.TreeSet<>();
    for (Object item : Item.itemRegistry) {
      if (test.test((Item) item)) names.add(Item.itemRegistry.getNameForObject(item));
    }
    JsonArray out = new JsonArray();
    for (String name : names) out.add(new JsonPrimitive(name));
    return out;
  }

  /** Whole pixels stay integers, so pages keep the numbers they always had. */
  private static Number rounded(double value) {
    double result = Math.round(value * 100) / 100.0;
    if (result == Math.rint(result)) return (int) result;
    return result;
  }

  private static JsonObject page(
    Page page,
    Function<ItemStack, String> retain,
    Function<FluidStack, String> retainFluid
  ) {
    JsonObject out = new JsonObject();
    java.util.Set<String> filled = new java.util.LinkedHashSet<>();
    java.util.Set<String> drained = new java.util.LinkedHashSet<>();
    out.addProperty("height", page.height);
    if (page.error != null) out.addProperty("error", page.error);
    JsonArray slots = new JsonArray();
    for (Slot slot : page.slots) {
      JsonObject s = new JsonObject();
      s.addProperty("role", slot.role);
      s.addProperty("x", slot.x);
      s.addProperty("y", slot.y);
      if (slot.tank) {
        s.addProperty("tank", true);
        s.addProperty("width", slot.width);
        s.addProperty("height", slot.height);
        if (slot.capacity > 0) s.addProperty("capacity", slot.capacity);
        if (slot.fromTop) s.addProperty("fromTop", true);
      }
      if (slot.total != slot.items.size() + slot.fluids.size()) s.addProperty(
        "alternativeCount",
        slot.total
      );
      JsonArray alternatives = new JsonArray();
      for (ItemStack item : slot.items) {
        JsonObject alternative = alternative(item, retain, retainFluid);
        if (alternative == null) continue;
        alternatives.add(alternative);
        if (!alternative.has("fluid") && !panel.contains(stackKey(item))) unlisted.add(
          alternative.get("goodsId").getAsString()
        );
      }
      for (FluidStack fluid : slot.fluids) {
        JsonObject alternative = new JsonObject();
        String id =
          retainFluid == null ? "f:" + fluid.getFluid().getName() : retainFluid.apply(fluid);
        alternative.addProperty("goodsId", id);
        alternative.addProperty("amount", fluid.amount);
        alternative.addProperty("fluid", true);
        alternatives.add(alternative);
        ("input".equals(slot.role) ? drained : filled).add(id);
      }
      s.add("alternatives", alternatives);
      slots.add(s);
    }
    out.add("slots", slots);
    JsonArray texts = new JsonArray();
    for (Text text : page.texts) {
      JsonObject t = new JsonObject();
      t.addProperty("text", text.text);
      t.addProperty("x", rounded(text.x));
      t.addProperty("y", rounded(text.y));
      t.addProperty("color", text.color & 0xFFFFFF);
      if (text.shadow) t.addProperty("shadow", true);
      if (Math.abs(text.scale - 1) > 0.001f) t.addProperty("scale", rounded(text.scale));
      if (text.small) t.addProperty("small", true);
      texts.add(t);
    }
    out.add("texts", texts);
    if (!page.lines.isEmpty()) {
      JsonArray lines = new JsonArray();
      for (Line line : page.lines) {
        JsonObject l = new JsonObject();
        JsonArray points = new JsonArray();
        for (double point : line.points) points.add(new JsonPrimitive(rounded(point)));
        l.add("points", points);
        l.addProperty("color", line.color.getRGB() & 0xFFFFFF);
        lines.add(l);
      }
      out.add("lines", lines);
    }
    if (!page.icons.isEmpty()) {
      JsonArray icons = new JsonArray();
      for (Icon icon : page.icons) {
        JsonObject i = alternative(icon.item, retain, retainFluid);
        if (i == null) continue;
        i.remove("amount");
        if (icon.texture != null) i.addProperty("texture", icon.texture);
        i.addProperty("x", rounded(icon.x));
        i.addProperty("y", rounded(icon.y));
        i.addProperty("size", rounded(icon.size));
        JsonArray notes = new JsonArray();
        for (String note : icon.notes) notes.add(new JsonPrimitive(note));
        i.add("notes", notes);
        icons.add(i);
      }
      out.add("icons", icons);
    }
    if (!page.gauges.isEmpty()) {
      JsonArray gauges = new JsonArray();
      for (Gauge gauge : page.gauges) {
        JsonObject g = new JsonObject();
        g.addProperty("x", gauge.bounds.x);
        g.addProperty("y", gauge.bounds.y);
        g.addProperty("width", gauge.bounds.width);
        g.addProperty("height", gauge.bounds.height);
        g.addProperty("level", rounded(gauge.level));
        g.addProperty("note", gauge.note);
        gauges.add(g);
      }
      out.add("gauges", gauges);
    }
    JsonArray recipesFor = new JsonArray();
    for (ItemStack stack : page.recipesFor.values()) {
      JsonObject alternative = alternative(stack, retain, retainFluid);
      if (alternative != null) recipesFor.add(alternative.get("goodsId"));
    }
    JsonArray usagesFor = new JsonArray();
    for (ItemStack stack : page.usagesFor.values()) {
      JsonObject alternative = alternative(stack, retain, retainFluid);
      if (alternative != null) usagesFor.add(alternative.get("goodsId"));
    }
    // Clicking a tank asks for its fluid, which the item queries above cannot cover.
    for (String id : filled) recipesFor.add(new JsonPrimitive(id));
    for (String id : drained) usagesFor.add(new JsonPrimitive(id));
    out.add("recipesFor", recipesFor);
    out.add("usagesFor", usagesFor);
    return out;
  }

  private static JsonObject alternative(
    ItemStack stack,
    Function<ItemStack, String> retain,
    Function<FluidStack, String> retainFluid
  ) {
    try {
      JsonObject out = new JsonObject();
      FluidStack fluid = null;
      try {
        fluid = StackInfo.getFluid(stack);
      } catch (Throwable ignored) {}
      boolean display =
        Item.itemRegistry.getNameForObject(stack.getItem()) != null &&
        String.valueOf(Item.itemRegistry.getNameForObject(stack.getItem()))
          .toLowerCase()
          .contains("fluiddisplay");
      if (fluid != null && fluid.getFluid() != null && display) {
        out.addProperty(
          "goodsId",
          retainFluid == null ? "f:" + fluid.getFluid().getName() : retainFluid.apply(fluid)
        );
        out.addProperty("amount", fluid.amount);
        out.addProperty("fluid", true);
        return out;
      }
      out.addProperty("goodsId", retain.apply(stack));
      out.addProperty("amount", stack.stackSize);
      return out;
    } catch (Throwable error) {
      System.out.println("[BrowserNeiRegistryCapture] skipped stack " + stack + ": " + error);
      return null;
    }
  }

  // ------------------------------------------------------------ GT categories

  /**
   * GT5 splits some recipe maps into NEI category handlers
   * ({@code GTNEIDefaultHandler} per {@code RecipeCategory}). Record the
   * recipes outside their map's default category with a fingerprint the pack
   * builder matches against NESQL's recipes of the same map.
   */
  private static JsonArray gtRecipeCategories(
    Function<ItemStack, String> retain,
    Function<FluidStack, String> retainFluid
  ) throws Exception {
    JsonArray out = new JsonArray();
    Map<?, ?> maps = (Map<?, ?>) Class.forName("gregtech.api.recipe.RecipeMap")
      .getField("ALL_RECIPE_MAPS")
      .get(null);
    for (Object map : maps.values()) {
      Object defaultCategory = map.getClass().getMethod("getDefaultRecipeCategory").invoke(map);
      Map<Object, JsonArray> byCategory = new IdentityHashMap<>();
      for (Object recipe : (Collection<?>) map.getClass().getMethod("getAllRecipes").invoke(map)) {
        Object category = recipe.getClass().getMethod("getRecipeCategory").invoke(recipe);
        if (category == null || category == defaultCategory) continue;
        JsonArray list = byCategory.get(category);
        if (list == null) byCategory.put(category, (list = new JsonArray()));
        list.add(fingerprint(recipe, retain, retainFluid));
      }
      for (Map.Entry<Object, JsonArray> entry : byCategory.entrySet()) {
        Object category = entry.getKey();
        JsonObject row = new JsonObject();
        row.addProperty("recipeMap", (String) map.getClass().getField("unlocalizedName").get(map));
        row.addProperty(
          "category",
          (String) category.getClass().getField("unlocalizedName").get(category)
        );
        try {
          Object setting = (
            (java.util.function.Supplier<?>) category
              .getClass()
              .getField("settingSupplier")
              .get(category)
          ).get();
          row.addProperty("setting", String.valueOf(setting));
        } catch (Throwable ignored) {}
        row.add("recipes", entry.getValue());
        out.add(row);
      }
    }
    return out;
  }

  private static JsonObject fingerprint(
    Object recipe,
    Function<ItemStack, String> retain,
    Function<FluidStack, String> retainFluid
  ) throws Exception {
    Class<?> type = recipe.getClass();
    JsonObject out = new JsonObject();
    out.addProperty("duration", type.getField("mDuration").getInt(recipe));
    out.addProperty("eut", type.getField("mEUt").getInt(recipe));
    out.addProperty("hidden", type.getField("mHidden").getBoolean(recipe));
    out.add("itemInputs", items((ItemStack[]) type.getField("mInputs").get(recipe), retain));
    out.add("itemOutputs", items((ItemStack[]) type.getField("mOutputs").get(recipe), retain));
    out.add(
      "fluidInputs",
      fluids((FluidStack[]) type.getField("mFluidInputs").get(recipe), retainFluid)
    );
    out.add(
      "fluidOutputs",
      fluids((FluidStack[]) type.getField("mFluidOutputs").get(recipe), retainFluid)
    );
    return out;
  }

  private static JsonArray items(ItemStack[] stacks, Function<ItemStack, String> retain) {
    JsonArray out = new JsonArray();
    if (stacks != null) for (ItemStack stack : stacks) {
      if (stack == null || stack.getItem() == null) continue;
      try {
        JsonArray pair = new JsonArray();
        pair.add(new JsonPrimitive(retain.apply(stack)));
        pair.add(new JsonPrimitive(stack.stackSize));
        out.add(pair);
      } catch (Throwable ignored) {}
    }
    return out;
  }

  private static JsonArray fluids(FluidStack[] stacks, Function<FluidStack, String> retain) {
    JsonArray out = new JsonArray();
    if (stacks != null) for (FluidStack stack : stacks) {
      if (stack == null || stack.getFluid() == null) continue;
      JsonArray pair = new JsonArray();
      pair.add(new JsonPrimitive(retain.apply(stack)));
      pair.add(new JsonPrimitive(stack.amount));
      out.add(pair);
    }
    return out;
  }

  // ------------------------------------------------------------ util

  private interface Getter {
    String get() throws Exception;
  }

  private static String safe(Getter getter) {
    try {
      return getter.get();
    } catch (Throwable error) {
      return null;
    }
  }

  private static String owner(Object handler, String name) {
    for (Class<?> type = handler.getClass(); type != null; type = type.getSuperclass()) {
      try {
        Method method = type.getDeclaredMethod(name, int.class);
        if (!Modifier.isAbstract(method.getModifiers())) return type.getName();
      } catch (NoSuchMethodException ignored) {}
    }
    return null;
  }

  private static int intField(Object target, String name, int fallback) {
    try {
      return ((Number) target.getClass().getField(name).get(target)).intValue();
    } catch (Throwable error) {
      return fallback;
    }
  }

  private static Object declared(Object target, String name) throws Exception {
    for (Class<?> type = target.getClass(); type != null; type = type.getSuperclass()) {
      try {
        Field field = type.getDeclaredField(name);
        field.setAccessible(true);
        return field.get(target);
      } catch (NoSuchFieldException ignored) {}
    }
    return null;
  }

  private static Method method(Class<?> owner, String name) {
    for (Class<?> type = owner; type != null; type = type.getSuperclass()) {
      try {
        Method method = type.getDeclaredMethod(name);
        method.setAccessible(true);
        return method;
      } catch (NoSuchMethodException ignored) {}
    }
    return null;
  }

  private static boolean hasMethod(Object target, String name) {
    return method(target.getClass(), name) != null;
  }

  private static Object call(Object target, String name) throws Exception {
    Method method = method(target.getClass(), name);
    if (method == null) throw new NoSuchMethodException(target.getClass().getName() + "." + name);
    return method.invoke(target);
  }

  private static Field field(Class<?> type, String... names) throws NoSuchFieldException {
    for (String name : names) {
      try {
        Field field = type.getDeclaredField(name);
        field.setAccessible(true);
        return field;
      } catch (NoSuchFieldException ignored) {}
    }
    throw new NoSuchFieldException(type.getName() + "." + names[0]);
  }

  private static JsonElement reflect(Object value) {
    if (value == null) return JsonNull.INSTANCE;
    JsonObject out = new JsonObject();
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
          else if (v != null) out.addProperty(field.getName(), String.valueOf(v));
        } catch (Throwable ignored) {}
      }
    }
    return out;
  }

  /** The dataset's ID for a stack. */
  static String goodsId(ItemStack stack) {
    String name = String.valueOf(Item.itemRegistry.getNameForObject(stack.getItem()));
    String id = "i:" + name + ":" + stack.getItemDamage();
    if (stack.hasTagCompound()) id += ":" + sha1(ItemNbt.text(stack));
    return id;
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
