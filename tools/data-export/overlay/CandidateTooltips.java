package com.github.dcysteine.nesql.exporter.main;

import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import net.minecraft.entity.player.EntityPlayer;
import net.minecraft.item.ItemStack;

/** Remembers the tooltips of NEI's items while multiblocks are recorded. */
public final class CandidateTooltips {

  private static final Map<ItemStack, List<?>> KNOWN = new IdentityHashMap<>();

  private CandidateTooltips() {}

  static void clear() {
    KNOWN.clear();
  }

  public static List<?> of(ItemStack stack, EntityPlayer player, boolean advanced) {
    if (!BrowserMultiblockCapture.recording()) return stack.getTooltip(player, advanced);
    List<?> known = KNOWN.get(stack);
    if (known == null) KNOWN.put(stack, (known = stack.getTooltip(player, advanced)));
    return known;
  }
}
