package com.github.dcysteine.nesql.exporter.util;

import java.util.ArrayList;
import java.util.List;
import net.minecraft.client.Minecraft;
import net.minecraft.enchantment.Enchantment;
import net.minecraft.init.Items;
import net.minecraft.item.ItemStack;
import net.minecraft.nbt.NBTTagCompound;
import net.minecraft.nbt.NBTTagList;

/** An item's tooltip as the player reads it. */
public final class ItemTooltip {

  private ItemTooltip() {}

  @SuppressWarnings("unchecked")
  public static String text(ItemStack stack) {
    List<String> lines = new ArrayList<>(
      (List<String>) stack.getTooltip(Minecraft.getMinecraft().thePlayer, true)
    );
    // Chromatic Tooltips draws a book's enchantments itself and drops the
    // game's lines, which leaves every enchanted book with the same tooltip.
    if (stack.getItem() == Items.enchanted_book) {
      int line = Math.min(1, lines.size());
      for (String name : storedEnchantments(stack)) {
        if (!lines.contains(name)) lines.add(line++, name);
      }
    }
    return String.join("\n", lines);
  }

  /** The lines that {@code ItemEnchantedBook.addInformation} adds in the plain game. */
  private static List<String> storedEnchantments(ItemStack stack) {
    List<String> names = new ArrayList<>();
    NBTTagList stored = Items.enchanted_book.func_92110_g(stack);
    for (int i = 0; i < stored.tagCount(); i++) {
      NBTTagCompound entry = stored.getCompoundTagAt(i);
      int id = entry.getShort("id");
      if (id < 0 || id >= Enchantment.enchantmentsList.length) continue;
      Enchantment enchantment = Enchantment.enchantmentsList[id];
      if (enchantment != null) names.add(enchantment.getTranslatedName(entry.getShort("lvl")));
    }
    return names;
  }
}
