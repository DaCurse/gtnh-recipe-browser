package com.github.dcysteine.nesql.exporter.mixins;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * Upgrade cards list the machines that take them, in the order of the machines' place in memory.
 * This sorts them by item.
 */
@Mixin(targets = "appeng.items.materials.ItemMultiMaterial", remap = false)
public abstract class UpgradeOrderMixin {

  @Redirect(
    method = "addCheckedInformation",
    at = @At(value = "INVOKE", target = "Ljava/util/Map;entrySet()Ljava/util/Set;")
  )
  private Set<Map.Entry<ItemStack, Integer>> nesql$ordered(Map<ItemStack, Integer> machines) {
    List<Map.Entry<ItemStack, Integer>> sorted = new ArrayList<>(machines.entrySet());
    sorted.sort(
      Comparator.<Map.Entry<ItemStack, Integer>>comparingInt(entry ->
        Item.getIdFromItem(entry.getKey().getItem())
      ).thenComparingInt(entry -> entry.getKey().getItemDamage())
    );
    return new LinkedHashSet<>(sorted);
  }
}
