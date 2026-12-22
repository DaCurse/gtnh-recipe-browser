package com.github.dcysteine.nesql.exporter.main;

import codechicken.nei.recipe.GuiRecipeTab;
import codechicken.nei.recipe.HandlerInfo;
import codechicken.nei.recipe.ICraftingHandler;
import codechicken.nei.recipe.IRecipeHandler;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.awt.image.BufferedImage;
import java.io.File;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Collections;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import javax.imageio.ImageIO;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.texture.SimpleTexture;
import net.minecraft.client.resources.FileResourcePack;
import net.minecraft.client.resources.SimpleReloadableResourceManager;
import net.minecraft.client.shader.Framebuffer;
import net.minecraft.util.ResourceLocation;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;

/**
 * What each NEI handler paints behind its first recipe, in the browser's theme.
 *
 * <p>nei-handler-art.mjs packs these pictures into the atlas the app ships. It
 * runs last, on the client thread: it swaps the game's GUI textures for the
 * Shadow UI ones, and nothing else in an export may be drawn with those.
 */
final class BrowserNeiHandlerArt {

  private static final Pattern TEXTURE = Pattern.compile("assets/([^/]+)/(.+\\.png)");

  private BrowserNeiHandlerArt() {}

  static void capture() throws Exception {
    String destination = System.getProperty("nesql.nei.art");
    if (destination == null) return;
    File directory = new File(destination);
    directory.mkdirs();
    useTextures(new File(System.getProperty("nesql.nei.artPack")));
    JsonArray index = new JsonArray();
    for (ICraftingHandler handler : BrowserNeiRegistryCapture.recipeLists()) {
      // The app draws GregTech's own pages from their captured layout.
      if (handler.getClass().getName().startsWith("gregtech.")) continue;
      ExportProgress.tick();
      JsonObject entry = new JsonObject();
      entry.addProperty("class", handler.getClass().getName());
      entry.addProperty("tabName", handler.getRecipeTabName());
      try {
        HandlerInfo info = GuiRecipeTab.getHandlerInfo(handler);
        int width = Math.max(1, info.getWidth());
        int height = Math.max(1, Math.max(info.getHeight(), handler.getRecipeHeight(0)));
        String name = String.format("%03d.png", index.size());
        renderBackground(handler, width, height, new File(directory, name));
        entry.addProperty("file", name);
      } catch (Throwable error) {
        entry.addProperty("error", error.toString());
      }
      index.add(entry);
    }
    Minecraft.getMinecraft().getFramebuffer().bindFramebuffer(true);
    Files.write(
      new File(directory, "index.json").toPath(),
      new GsonBuilder().setPrettyPrinting().create().toJson(index).getBytes(StandardCharsets.UTF_8)
    );
  }

  /** Put a resource pack on top without the minutes-long reload of every atlas. */
  private static void useTextures(File pack) throws Exception {
    Minecraft minecraft = Minecraft.getMinecraft();
    ((SimpleReloadableResourceManager) minecraft.getResourceManager()).reloadResourcePack(
      new FileResourcePack(pack)
    );
    try (ZipFile archive = new ZipFile(pack)) {
      for (ZipEntry entry : Collections.list(archive.entries())) {
        Matcher texture = TEXTURE.matcher(entry.getName());
        // Block and item textures live in the atlases, not in files of their own.
        if (!texture.matches() || texture.group(2).matches("textures/(blocks|items)/.*")) continue;
        ResourceLocation location = new ResourceLocation(texture.group(1), texture.group(2));
        minecraft.getTextureManager().loadTexture(location, new SimpleTexture(location));
      }
    }
  }

  private static void renderBackground(IRecipeHandler handler, int width, int height, File file)
    throws Exception {
    Framebuffer buffer = new Framebuffer(width, height, true);
    try {
      buffer.setFramebufferColor(0f, 0f, 0f, 0f);
      buffer.framebufferClear();
      buffer.bindFramebuffer(true);
      GL11.glMatrixMode(GL11.GL_PROJECTION);
      GL11.glPushMatrix();
      GL11.glLoadIdentity();
      GL11.glOrtho(0, width, height, 0, 1000, 3000);
      GL11.glMatrixMode(GL11.GL_MODELVIEW);
      GL11.glPushMatrix();
      GL11.glLoadIdentity();
      GL11.glTranslatef(0f, 0f, -2000f);
      GL11.glDisable(GL11.GL_LIGHTING);
      GL11.glEnable(GL11.GL_TEXTURE_2D);
      GL11.glEnable(GL11.GL_BLEND);
      GL11.glBlendFunc(GL11.GL_SRC_ALPHA, GL11.GL_ONE_MINUS_SRC_ALPHA);
      GL11.glColor4f(1f, 1f, 1f, 1f);
      try {
        handler.drawBackground(0);
      } finally {
        GL11.glMatrixMode(GL11.GL_PROJECTION);
        GL11.glPopMatrix();
        GL11.glMatrixMode(GL11.GL_MODELVIEW);
        GL11.glPopMatrix();
      }
      ByteBuffer pixels = BufferUtils.createByteBuffer(width * height * 4);
      GL11.glReadPixels(0, 0, width, height, GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, pixels);
      BufferedImage image = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
      for (int y = 0; y < height; y++) for (int x = 0; x < width; x++) {
        int i = ((height - 1 - y) * width + x) * 4;
        int r = pixels.get(i) & 255,
          g = pixels.get(i + 1) & 255,
          b = pixels.get(i + 2) & 255,
          a = pixels.get(i + 3) & 255;
        image.setRGB(x, y, (a << 24) | (r << 16) | (g << 8) | b);
      }
      ImageIO.write(image, "png", file);
    } finally {
      buffer.unbindFramebuffer();
      buffer.deleteFramebuffer();
    }
  }
}
