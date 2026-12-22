package com.github.dcysteine.nesql.exporter.main;

import codechicken.nei.ItemList;
import codechicken.nei.NEIClientConfig;
import codechicken.nei.recipe.GuiCraftingRecipe;
import codechicken.nei.recipe.GuiUsageRecipe;
import codechicken.nei.recipe.IRecipeHandler;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.Writer;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;
import java.util.Collection;
import java.util.List;
import net.minecraft.client.Minecraft;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraftforge.fluids.Fluid;
import net.minecraftforge.fluids.FluidRegistry;
import net.minecraftforge.fluids.FluidStack;
import thaumcraft.common.lib.research.ResearchManager;
import thaumcraft.common.lib.research.ScanManager;

/**
 * The tabs NEI opens for a fixed set of items, in NEI's order.
 *
 * <p>tests/browser/nei-parity.mjs compares the browser's tabs with this list.
 * Handlers of equal priority keep their registration order, which can differ
 * between launches, so the list comes from the same client as the dataset.
 */
final class BrowserNeiTabReference {

  private BrowserNeiTabReference() {}

  static void write() throws Exception {
    String destination = System.getProperty("nesql.nei.reference");
    if (destination == null) return;
    JsonObject definition = new JsonParser()
      .parse(read(Paths.get(System.getProperty("nesql.nei.samples"))))
      .getAsJsonObject();
    JsonArray samples = new JsonArray();
    for (JsonElement sample : definition.getAsJsonArray("samples"))
      samples.add(capture(sample.getAsJsonObject()));
    JsonObject result = new JsonObject();
    result.addProperty("schemaVersion", 1);
    result.add("samples", samples);
    try (
      Writer writer = Files.newBufferedWriter(
        Paths.get(destination),
        StandardCharsets.UTF_8,
        StandardOpenOption.CREATE_NEW
      )
    ) {
      new GsonBuilder().disableHtmlEscaping().create().toJson(result, writer);
    }
  }

  private static String read(java.nio.file.Path path) throws Exception {
    return new String(Files.readAllBytes(path), StandardCharsets.UTF_8);
  }

  private static JsonObject capture(JsonObject sample) {
    JsonObject captured = new JsonObject();
    captured.add("id", sample.get("id"));
    try {
      ItemStack stack = resolveSample(sample, captured);
      captured.addProperty("goodsId", BrowserNeiRegistryCapture.goodsId(stack));
      // Items Containing Aspect answers only for items the player has scanned.
      ResearchManager.completeScannedObjectUnsaved(
        Minecraft.getMinecraft().thePlayer.getCommandSenderName(),
        "@" + ScanManager.generateItemHash(stack.getItem(), stack.getItemDamage())
      );
      captured.add("recipes", tabs(GuiCraftingRecipe.getCraftingHandlers("item", stack)));
      captured.add("usages", tabs(GuiUsageRecipe.getUsageHandlers("item", stack)));
    } catch (Throwable error) {
      error.printStackTrace();
      captured.addProperty("error", error.toString());
    }
    return captured;
  }

  private static JsonArray tabs(List<? extends IRecipeHandler> handlers) {
    JsonArray tabs = new JsonArray();
    for (IRecipeHandler handler : handlers) {
      JsonObject tab = new JsonObject();
      tab.addProperty("class", handler.getClass().getName());
      tab.addProperty("handlerKey", NEIClientConfig.HANDLER_ID_FUNCTION.apply(handler));
      tab.addProperty("recipeName", handler.getRecipeName());
      tab.addProperty("recipeTabName", handler.getRecipeTabName());
      tab.addProperty("numRecipes", handler.numRecipes());
      tabs.add(tab);
    }
    return tabs;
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

  private interface Name {
    String get() throws Exception;
  }

  private static String safe(Name name) {
    try {
      return name.get();
    } catch (Throwable error) {
      return null;
    }
  }
}
