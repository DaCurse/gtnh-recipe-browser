package com.github.dcysteine.nesql.exporter.util;

import cpw.mods.fml.relauncher.ReflectionHelper;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.FontRenderer;

/**
 * Angelica measures text with the widths of the newest or last used font renderer, and a new one has
 * none. Every letter is then 0 wide, until the game draws some text. Tooltips that shorten long
 * lines came out in full.
 */
public final class LetterWidths {

  private LetterWidths() {}

  /** Gives a new font renderer the widths of the game's own. */
  public static void share(FontRenderer font) {
    int[] known = widths(Minecraft.getMinecraft().fontRenderer);
    System.arraycopy(known, 0, widths(font), 0, known.length);
  }

  private static int[] widths(FontRenderer font) {
    return ReflectionHelper.getPrivateValue(FontRenderer.class, font, "charWidth", "field_78286_d");
  }
}
