package com.github.dcysteine.nesql.exporter.util;

import java.util.HashMap;
import java.util.Map;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.nbt.NBTTagCompound;

/**
 * The one spelling of an item's NBT that its ID is made from.
 *
 * <p>The order in which a compound prints its keys depends on how the compound
 * was built: Hodgepodge stores them in an open hash map, and copying a stack
 * resizes that map. Two stacks the game calls equal can print differently, and
 * would be exported as two items that share their recipes between them.
 *
 * <p>The first spelling met wins. A fixed key order would also be unique, but it
 * would rename tens of thousands of items that links and saved recipe searches
 * already point to.
 */
public final class ItemNbt {

  private static final Map<Key, String> TEXTS = new HashMap<>();

  private ItemNbt() {}

  /** NBT text for a stack that has a tag. */
  public static synchronized String text(ItemStack stack) {
    NBTTagCompound tag = stack.getTagCompound();
    String known = TEXTS.get(new Key(stack, tag));
    if (known != null) return known;
    String text = tag.toString();
    // The stack may still change, so the key needs its own copy.
    TEXTS.put(new Key(stack, (NBTTagCompound) tag.copy()), text);
    return text;
  }

  private static final class Key {

    private final Item item;
    private final int damage;
    private final NBTTagCompound tag;

    private Key(ItemStack stack, NBTTagCompound tag) {
      this.item = stack.getItem();
      this.damage = stack.getItemDamage();
      this.tag = tag;
    }

    @Override
    public boolean equals(Object other) {
      if (!(other instanceof Key)) return false;
      Key key = (Key) other;
      return item == key.item && damage == key.damage && tag.equals(key.tag);
    }

    @Override
    public int hashCode() {
      return (System.identityHashCode(item) * 31 + damage) * 31 + tag.hashCode();
    }
  }
}
