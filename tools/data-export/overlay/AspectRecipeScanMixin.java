package com.github.dcysteine.nesql.exporter.mixins;

import com.github.dcysteine.nesql.exporter.main.RecipeOutputIndex;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.item.Item;
import net.minecraft.item.crafting.CraftingManager;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;
import thaumcraft.common.lib.crafting.ThaumcraftCraftingManager;

/** Gives Thaumcraft's aspect calculation only the recipes that make the item. */
@Mixin(value = ThaumcraftCraftingManager.class, remap = false)
public abstract class AspectRecipeScanMixin {

  @Redirect(
    method = "generateTagsFromCraftingRecipes",
    at = @At(
      value = "INVOKE",
      target = "Lnet/minecraft/item/crafting/CraftingManager;func_77592_b()Ljava/util/List;"
    )
  )
  private static List<?> nesql$recipesFor(
    CraftingManager manager,
    Item item,
    int damage,
    ArrayList<List<?>> history
  ) {
    return RecipeOutputIndex.producing(manager.getRecipeList(), item, damage);
  }
}
