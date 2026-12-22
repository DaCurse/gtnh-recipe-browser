package com.github.dcysteine.nesql.exporter.main;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.item.crafting.IRecipe;
import net.minecraftforge.oredict.OreDictionary;

/**
 * Crafting recipes by what they make. Thaumcraft works out the aspects of an
 * item from the recipes that produce it, and walks the complete recipe list for
 * every item. For a whole export that is billions of steps.
 */
public final class RecipeOutputIndex {

  private static volatile boolean enabled;
  private static volatile RecipeOutputIndex current;

  private final List<?> source;
  private final int size;
  private final Map<Item, Map<Integer, List<IRecipe>>> recipes = new HashMap<>();

  private RecipeOutputIndex(List<?> source) {
    this.source = source;
    this.size = source.size();
    for (Object entry : source) {
      if (!(entry instanceof IRecipe)) continue;
      ItemStack output = ((IRecipe) entry).getRecipeOutput();
      if (output == null || output.getItem() == null) continue;
      recipes
        .computeIfAbsent(output.getItem(), ignored -> new HashMap<>())
        .computeIfAbsent(damage(output.getItemDamage()), ignored -> new ArrayList<>())
        .add((IRecipe) entry);
    }
  }

  /** Call once every mod has registered its recipes. */
  public static void enable() {
    enabled = true;
  }

  /** The recipes that Thaumcraft's own check would accept, in the same order. */
  public static List<?> producing(List<?> all, Item item, int damage) {
    if (!enabled) return all;
    RecipeOutputIndex index = current;
    if (index == null || index.source != all || index.size != all.size()) current = index =
      new RecipeOutputIndex(all);
    List<IRecipe> found = index.recipes
      .getOrDefault(item, Collections.emptyMap())
      .get(damage(damage));
    return found == null ? Collections.emptyList() : found;
  }

  /** Thaumcraft reads "any damage" as damage zero. */
  private static int damage(int value) {
    return value == OreDictionary.WILDCARD_VALUE ? 0 : value;
  }
}
