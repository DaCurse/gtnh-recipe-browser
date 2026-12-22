package com.github.dcysteine.nesql.exporter.main;

import codechicken.nei.recipe.GuiRecipeTab;
import codechicken.nei.recipe.HandlerInfo;
import codechicken.nei.recipe.IRecipeHandler;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.awt.image.BufferedImage;
import java.io.File;
import java.io.IOException;
import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import java.util.Set;
import javax.imageio.ImageIO;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiScreen;
import net.minecraft.client.shader.Framebuffer;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;

/**
 * Pictures of recipe pages as NEI itself draws them.
 *
 * <p>NEI's own recipe widget draws the background, the stacks with their
 * badges and the foreground. The browser's pages are compared with these
 * pictures; nothing in a dataset is made from them.
 */
final class BrowserNeiPageImages {

  private static final int SCALE = 3;
  /** Handlers may draw a little outside their page. */
  private static final int MARGIN = 16;

  private final File directory;
  private final JsonArray index = new JsonArray();

  BrowserNeiPageImages(File directory) {
    this.directory = directory;
    directory.mkdirs();
    // A retried game run draws every page again and may draw fewer.
    File[] earlier = directory.listFiles((parent, name) ->
      name.matches("\\d{4}\\.png|index\\.json")
    );
    if (earlier != null) for (File file : earlier) file.delete();
    ExportProgress.step("page-images");
  }

  void draw(IRecipeHandler handler, JsonObject facts, Set<Integer> pages) {
    for (int page : pages) {
      ExportProgress.tick();
      JsonObject entry = new JsonObject();
      for (String fact : new String[] { "class", "handlerId", "overlayIdentifier", "tabName" })
        if (facts.has(fact)) entry.add(fact, facts.get(fact));
      entry.addProperty("page", page);
      try {
        HandlerInfo info = GuiRecipeTab.getHandlerInfo(handler);
        int width = Math.max(1, info.getWidth());
        int height = handler.getRecipeHeight(page);
        if (height <= 0) height = info.getHeight();
        String name = String.format("%04d.png", index.size());
        ImageIO.write(picture(handler, page, width, height), "png", new File(directory, name));
        entry.addProperty("file", name);
        entry.addProperty("width", width);
        entry.addProperty("height", height);
        entry.addProperty("scale", SCALE);
        entry.addProperty("margin", MARGIN);
      } catch (Throwable error) {
        Throwable cause = error instanceof InvocationTargetException ? error.getCause() : error;
        entry.addProperty("error", String.valueOf(cause));
      }
      index.add(entry);
    }
  }

  void finish() throws IOException {
    Files.write(
      new File(directory, "index.json").toPath(),
      new GsonBuilder().setPrettyPrinting().create().toJson(index).getBytes(StandardCharsets.UTF_8)
    );
  }

  private static BufferedImage picture(IRecipeHandler handler, int page, int width, int height)
    throws Exception {
    // The exporter compiles against an older NEI API than the game ships.
    Class<?> type = Class.forName("codechicken.nei.recipe.widget.RecipeWidget");
    Constructor<?> create = type.getConstructor(IRecipeHandler.class, List.class);
    Object widget = create.newInstance(handler, java.util.Collections.singletonList(page));
    Method draw = type.getMethod("draw", int.class, int.class);
    type.getMethod("setLocation", int.class, int.class).invoke(widget, 0, 0);

    Minecraft minecraft = Minecraft.getMinecraft();
    int columns = (width + 2 * MARGIN) * SCALE;
    int rows = (height + 2 * MARGIN) * SCALE;
    Framebuffer buffer = new Framebuffer(columns, rows, true);
    GuiScreen before = minecraft.currentScreen;
    // NEI sizes its badges by the open screen.
    GuiScreen screen = new GuiScreen() {};
    screen.width = minecraft.displayWidth / SCALE;
    screen.height = minecraft.displayHeight / SCALE;
    try {
      minecraft.currentScreen = screen;
      buffer.setFramebufferColor(198 / 255f, 198 / 255f, 198 / 255f, 1f);
      buffer.framebufferClear();
      buffer.bindFramebuffer(true);
      GL11.glPushAttrib(GL11.GL_ALL_ATTRIB_BITS);
      GL11.glMatrixMode(GL11.GL_PROJECTION);
      GL11.glPushMatrix();
      GL11.glLoadIdentity();
      GL11.glOrtho(0, width + 2 * MARGIN, height + 2 * MARGIN, 0, 1000, 3000);
      GL11.glMatrixMode(GL11.GL_MODELVIEW);
      GL11.glPushMatrix();
      GL11.glLoadIdentity();
      GL11.glTranslatef(MARGIN, MARGIN, -2000f);
      GL11.glDisable(GL11.GL_LIGHTING);
      GL11.glEnable(GL11.GL_DEPTH_TEST);
      GL11.glEnable(GL11.GL_ALPHA_TEST);
      GL11.glEnable(GL11.GL_TEXTURE_2D);
      GL11.glColor4f(1f, 1f, 1f, 1f);
      try {
        draw.invoke(widget, -1000, -1000);
      } finally {
        GL11.glMatrixMode(GL11.GL_PROJECTION);
        GL11.glPopMatrix();
        GL11.glMatrixMode(GL11.GL_MODELVIEW);
        GL11.glPopMatrix();
        GL11.glPopAttrib();
      }
      ByteBuffer pixels = BufferUtils.createByteBuffer(columns * rows * 4);
      GL11.glReadPixels(0, 0, columns, rows, GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, pixels);
      BufferedImage image = new BufferedImage(columns, rows, BufferedImage.TYPE_INT_RGB);
      for (int y = 0; y < rows; y++) for (int x = 0; x < columns; x++) {
        int i = ((rows - 1 - y) * columns + x) * 4;
        int red = pixels.get(i) & 255;
        int green = pixels.get(i + 1) & 255;
        int blue = pixels.get(i + 2) & 255;
        image.setRGB(x, y, (red << 16) | (green << 8) | blue);
      }
      return image;
    } finally {
      minecraft.currentScreen = before;
      buffer.deleteFramebuffer();
      minecraft.getFramebuffer().bindFramebuffer(true);
    }
  }
}
