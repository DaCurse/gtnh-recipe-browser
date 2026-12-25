package com.github.dcysteine.nesql.exporter.util;

import com.github.dcysteine.nesql.exporter.main.ExportProgress;
import com.github.dcysteine.nesql.still.StillClock;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import net.minecraft.client.Minecraft;
import net.minecraft.enchantment.Enchantment;
import net.minecraft.entity.player.EntityPlayer;
import net.minecraft.init.Items;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.nbt.NBTTagCompound;
import net.minecraft.nbt.NBTTagList;
import net.minecraft.util.EnumChatFormatting;
import net.minecraftforge.event.ForgeEventFactory;

/** An item's name and tooltip as the player reads them. */
public final class ItemTooltip {

  /**
   * Chromatic Tooltips writes the number of a part that it draws itself, such as an animated line,
   * between two formatting codes of its own.
   */
  private static final Pattern DRAWN_PART = Pattern.compile(
    "\u00a7z\\d+\u00a7Z|\u00a7Z\\d+\u00a7z"
  );

  /** GuideNH adds how to open its guide once in a while, to whichever item comes next. */
  private static final Pattern GUIDE_HINT = Pattern.compile("Hold \\[.*] to open guide");

  /** What Chromatic Tooltips shows for an item whose name can't be read. */
  private static final String UNNAMED = EnumChatFormatting.RED + "Unnamed";

  /** Items whose mod failed, by the kind of item and the place of the error. */
  private static final Map<String, Failure> FAILURES = new LinkedHashMap<>();

  private static boolean unmeasured;

  private ItemTooltip() {}

  private static final class Failure {

    final String item;
    final Throwable error;
    final Set<String> ids = new LinkedHashSet<>();

    Failure(String item, Throwable error) {
      this.item = item;
      this.error = error;
    }
  }

  public static String name(ItemStack stack) {
    try {
      return stack.getDisplayName();
    } catch (Exception | LinkageError error) {
      failed(stack, error);
      return UNNAMED;
    }
  }

  /** Notes that a mod failed to describe an item. {@link #reportFailures} lists it. */
  public static void failed(ItemStack stack, Throwable error) {
    String item = Item.itemRegistry.getNameForObject(stack.getItem());
    StackTraceElement[] trace = error.getStackTrace();
    String place = trace.length > 0 ? trace[0].toString() : "";
    FAILURES.computeIfAbsent(item + " " + error.getClass().getName() + " " + place, key ->
      new Failure(item, error)
    ).ids.add(IdUtil.itemId(stack));
  }

  /** One problem for all items that failed in the same way. */
  public static void reportFailures() {
    for (Failure failure : FAILURES.values())
      ExportProgress.problem(
        "name or tooltip of " +
          failure.ids.size() +
          " " +
          failure.item +
          ", such as " +
          failure.ids.iterator().next(),
        failure.error
      );
    FAILURES.clear();
  }

  /** Some items write in moving colors, or something else each time. */
  public static String text(ItemStack stack) {
    boolean stopped = StillClock.stopped();
    StillClock.stop(0);
    try {
      return read(stack);
    } finally {
      if (!stopped) StillClock.start();
    }
  }

  @SuppressWarnings("unchecked")
  private static List<String> lines(ItemStack stack) {
    EntityPlayer player = Minecraft.getMinecraft().thePlayer;
    try {
      return new ArrayList<>((List<String>) stack.getTooltip(player, true));
    } catch (Exception | LinkageError error) {
      failed(stack, error);
    }
    // The game shows the name and the lines from before the error.
    List<String> lines = new ArrayList<>();
    lines.add(name(stack));
    try {
      stack.getItem().addInformation(stack, player, lines, true);
      ForgeEventFactory.onItemTooltip(stack, player, lines, true);
    } catch (Exception | LinkageError error) {
      failed(stack, error);
    }
    return lines;
  }

  private static String read(ItemStack stack) {
    // LetterWidths prevents this. Some items would show their long text.
    if (!unmeasured && Minecraft.getMinecraft().fontRenderer.getStringWidth("Width") <= 0) {
      unmeasured = true;
      ExportProgress.problem(
        "tooltips from " + stack.getItem().getUnlocalizedName() + " on",
        new IllegalStateException("The game measures text as 0 wide")
      );
    }
    List<String> lines = lines(stack);
    // Chromatic Tooltips draws a book's enchantments itself and drops the
    // game's lines, which leaves every enchanted book with the same tooltip.
    if (stack.getItem() == Items.enchanted_book) {
      int line = Math.min(1, lines.size());
      for (String name : storedEnchantments(stack)) {
        if (!lines.contains(name)) lines.add(line++, name);
      }
    }
    lines.replaceAll(line -> line == null ? "null" : line);
    // The name stays, whatever it is.
    List<String> added = lines.subList(Math.min(1, lines.size()), lines.size());
    added.removeIf(line -> GUIDE_HINT.matcher(plain(line)).matches() || onlyDrawn(line));
    lines.replaceAll(line -> DRAWN_PART.matcher(line).replaceAll(""));
    return String.join("\n", lines);
  }

  private static boolean onlyDrawn(String line) {
    return (
      DRAWN_PART.matcher(line).find() && plain(DRAWN_PART.matcher(line).replaceAll("")).isEmpty()
    );
  }

  private static String plain(String line) {
    return EnumChatFormatting.getTextWithoutFormattingCodes(line).trim();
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
