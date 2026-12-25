package com.github.dcysteine.nesql.exporter.main;

import codechicken.nei.ItemList;
import com.github.dcysteine.nesql.exporter.util.ItemTooltip;
import cpw.mods.fml.common.FMLCommonHandler;
import cpw.mods.fml.common.eventhandler.SubscribeEvent;
import cpw.mods.fml.common.gameevent.TickEvent;
import cpw.mods.fml.relauncher.FMLInjectionData;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.time.Instant;
import java.util.concurrent.CountDownLatch;
import java.util.regex.Pattern;
import net.minecraft.client.Minecraft;
import net.minecraft.world.WorldSettings;
import net.minecraft.world.WorldType;
import thaumcraft.api.research.ResearchCategories;
import thaumcraft.common.lib.research.ResearchManager;

/**
 * Opt-in controller for unattended exports from a disposable Minecraft client.
 *
 * <p>The normal mod remains interactive unless {@code nesql.automation.enabled}
 * is true. The controller creates a new integrated creative world, explicitly
 * starts and waits for NEI item loading, normalizes the export player's
 * Thaumcraft state through server commands, runs the exporter, validates its
 * three durable outputs, writes an atomic status file, and shuts the client
 * down. The outer launcher owns the wall-clock timeout and process exit-code
 * checks.</p>
 */
public final class ExportAutomationController {

  public static final String ENABLED_PROPERTY = "nesql.automation.enabled";
  public static final String REPOSITORY_PROPERTY = "nesql.automation.repository";
  public static final String STATUS_PROPERTY = "nesql.automation.status";
  public static final String WORLD_PROPERTY = "nesql.automation.world";
  public static final String SEED_PROPERTY = "nesql.automation.seed";

  private static final Pattern SAFE_NAME = Pattern.compile("[A-Za-z0-9._-]+");
  private static final int WORLD_START_DELAY_TICKS = 80;
  private static final int WORLD_FAILURE_GRACE_TICKS = 200;
  private static final int WORLD_JOIN_TIMEOUT_TICKS = 6_000;
  private static final int PLAYER_SETTLE_TICKS = 100;
  /** Research counts as arrived when its number stays the same this long. */
  private static final int RESEARCH_SETTLE_TICKS = 60;
  private static final int RESEARCH_TIMEOUT_TICKS = 1_200;
  /** The client keeps ticking while NEI loads, so this phase needs its own limit. */
  private static final int NEI_LOAD_TIMEOUT_TICKS = 12_000;

  /** The time of day in the world during the whole export. */
  public static final long NOON = 6000;

  private enum Phase {
    BOOTING,
    STARTING_WORLD,
    LOADING_NEI,
    PREPARING_PLAYER,
    EXPORTING,
    COMPLETE,
    FAILED,
  }

  private final Minecraft minecraft = Minecraft.getMinecraft();
  private final String repositoryName;
  private final String worldName;
  private final long worldSeed;
  private final File statusFile;
  private int ticks;
  private int playerTicks;
  private int preparedTicks;
  private int research;
  private int researchTicks;
  private boolean worldStarted;
  private boolean neiLoadRequested;
  private boolean recorded;
  private boolean playerPrepared;
  private boolean exportStarted;
  private volatile Phase phase = Phase.BOOTING;

  private ExportAutomationController() {
    repositoryName = safeName(
      System.getProperty(REPOSITORY_PROPERTY, "browser-export"),
      "repository"
    );
    worldName = safeName(System.getProperty(WORLD_PROPERTY, "browser-export-world"), "world");
    worldSeed = parseSeed(System.getProperty(SEED_PROPERTY, "8675309"));
    String configuredStatus = System.getProperty(STATUS_PROPERTY, "").trim();
    File minecraftDirectory = (File) FMLInjectionData.data()[6];
    statusFile =
      configuredStatus.length() == 0
        ? new File(minecraftDirectory, "nesql-export-status.json")
        : new File(configuredStatus).getAbsoluteFile();
  }

  /** Installs the controller only for explicitly automated disposable runs. */
  public static void install() {
    if (!Boolean.parseBoolean(System.getProperty(ENABLED_PROPERTY, "false"))) return;
    ExportAutomationController controller = new ExportAutomationController();
    controller.writeStatus(Phase.BOOTING, "Waiting for the client main menu", null);
    ExportProgress.watch(controller.statusFile);
    FMLCommonHandler.instance().bus().register(controller);
    Logger.MOD.info(
      "Unattended NESQL export controller installed; status: {}",
      controller.statusFile
    );
  }

  @SubscribeEvent
  @SuppressWarnings("unused")
  public void onClientTick(TickEvent.ClientTickEvent event) {
    if (event.phase != TickEvent.Phase.END) return;
    if (phase == Phase.FAILED || phase == Phase.COMPLETE || exportStarted) return;

    ExportProgress.tick();
    try {
      ticks++;
      if (minecraft.thePlayer == null) {
        if (!worldStarted && minecraft.theWorld == null && ticks >= WORLD_START_DELAY_TICKS) {
          worldStarted = true;
          ExportProgress.step("world");
          writeStatus(Phase.STARTING_WORLD, "Creating disposable integrated world", null);
          WorldSettings settings = new WorldSettings(
            worldSeed,
            WorldSettings.GameType.CREATIVE,
            false,
            false,
            WorldType.FLAT
          ).enableCommands();
          minecraft.launchIntegratedServer(worldName, worldName, settings);
        }
        if (
          worldStarted &&
          ticks >= WORLD_START_DELAY_TICKS + WORLD_FAILURE_GRACE_TICKS &&
          !minecraft.isIntegratedServerRunning()
        ) {
          throw new IllegalStateException(
            "Disposable integrated server stopped before player join"
          );
        }
        if (worldStarted && ticks >= WORLD_START_DELAY_TICKS + WORLD_JOIN_TIMEOUT_TICKS) {
          throw new IllegalStateException("Timed out waiting to join disposable integrated world");
        }
        return;
      }

      playerTicks++;
      if (!neiLoadRequested && playerTicks >= PLAYER_SETTLE_TICKS) {
        neiLoadRequested = true;
        ExportProgress.step("nei-items");
        writeStatus(Phase.LOADING_NEI, "Waiting for the complete NEI item registry", null);
        stopTheSun();
        RecipeOutputIndex.enable();
        rebuildFacades();
        ItemList.loadItems();
      }
      if (!neiLoadRequested) return;
      if (!ItemList.loadFinished || ItemList.items.isEmpty()) {
        if (playerTicks > PLAYER_SETTLE_TICKS + NEI_LOAD_TIMEOUT_TICKS) {
          throw new IllegalStateException("NEI did not finish loading its item list");
        }
        return;
      }

      // The preview marks its recipes with the multiblocks, so every item with a mark needs them.
      if (!BrowserMultiblockCapture.scanned()) return;

      if (BrowserMultiblockCapture.enabled() && !recorded) {
        boolean only = Boolean.getBoolean("nesql.multiblocks.only");
        if (phase != Phase.EXPORTING) writeStatus(Phase.EXPORTING, "Recording multiblocks", null);
        try {
          if (!BrowserMultiblockCapture.tick()) return;
        } catch (Throwable error) {
          if (only) throw error;
          // The export is fine without. The launcher then records them in a run of their own.
          Logger.MOD.error("Recording the multiblocks failed", error);
        }
        recorded = true;
        if (!only) return;
        ExportProgress.step("done");
        writeStatus(Phase.COMPLETE, "Multiblocks recorded", null);
        exitClient(0);
        return;
      }

      if (!playerPrepared) {
        playerPrepared = true;
        ExportProgress.step("player");
        preparePlayer();
        writeStatus(
          Phase.PREPARING_PLAYER,
          "Applied static Thaumcraft research and warp state",
          null
        );
        return;
      }
      preparedTicks++;
      if (!researchArrived()) {
        if (preparedTicks > RESEARCH_TIMEOUT_TICKS) throw new IllegalStateException(
          "Thaumcraft did not unlock its research"
        );
        return;
      }
      if (minecraft.theWorld.getWorldTime() != NOON) throw new IllegalStateException(
        "It is not noon in the world but " + minecraft.theWorld.getWorldTime()
      );

      // Handlers draw while their pages are recorded, so the NEI registry
      // capture needs the client thread. The exporter thread converts it.
      if (
        System.getProperty("nesql.botania.snapshot") != null &&
        !BrowserNeiRegistryCapture.isCaptured()
      ) {
        writeStatus(Phase.PREPARING_PLAYER, "Capturing the NEI handler registry", null);
        BrowserNeiRegistryCapture.captureClientThread();
        ExportProgress.step("tab-reference");
        BrowserNeiTabReference.write();
        if (BrowserMobCapture.enabled()) {
          ExportProgress.step("quest-mobs");
          BrowserMobCapture.capture();
        }
        ExportProgress.step("settle");
        return;
      }

      startExport();
    } catch (Throwable error) {
      fail("Client bootstrap failed", error);
    }
  }

  /** Some tooltips, pages and icons follow the time of day. */
  private void stopTheSun() {
    minecraft.thePlayer.sendChatMessage("/gamerule doDaylightCycle false");
    minecraft.thePlayer.sendChatMessage("/time set " + NOON);
  }

  private void preparePlayer() {
    String player = minecraft.thePlayer.getCommandSenderName();
    minecraft.thePlayer.sendChatMessage("/tc research " + player + " all");
    minecraft.thePlayer.sendChatMessage("/tc aspect " + player + " all 50");
    minecraft.thePlayer.sendChatMessage("/tc warp " + player + " set 0");
    minecraft.thePlayer.sendChatMessage("/tc warp " + player + " set 0 PERM");
    minecraft.thePlayer.sendChatMessage("/tc warp " + player + " set 0 TEMP");
  }

  /** The integrated server handles the commands and syncs the result to the client. */
  private boolean researchArrived() {
    java.util.List<String> done = ResearchManager.getResearchForPlayerSafe(
      minecraft.thePlayer.getCommandSenderName()
    );
    int now = done == null ? 0 : done.size();
    researchTicks = now == research ? researchTicks + 1 : 0;
    research = now;
    return (
      now >= ResearchCategories.researchCategories.size() && researchTicks >= RESEARCH_SETTLE_TICKS
    );
  }

  /**
   * AE2 scans every block for facades once. Any thread that asked for the list
   * while mods were loading may have left an incomplete one behind.
   */
  private static void rebuildFacades() throws ReflectiveOperationException {
    for (Object item : net.minecraft.item.Item.itemRegistry) {
      if (!item.getClass().getName().equals("appeng.items.parts.ItemFacade")) continue;
      java.lang.reflect.Field cache = item.getClass().getDeclaredField("subTypes");
      cache.setAccessible(true);
      cache.set(item, null);
      java.util.List<?> facades = (java.util.List<?>) item
        .getClass()
        .getMethod("getFacades")
        .invoke(item);
      Logger.MOD.info("AE2 facades: {}", facades.size());
      return;
    }
    throw new IllegalStateException("AE2 has no facade item");
  }

  private void startExport() {
    exportStarted = true;
    ExportProgress.step("special-data");
    writeStatus(Phase.EXPORTING, "Exporting " + ItemList.items.size() + " NEI items", null);
    Thread exportThread = new Thread(
      new Runnable() {
        @Override
        public void run() {
          try {
            new Exporter(true, repositoryName).exportReportException();
            ItemTooltip.reportFailures();
            ExportProgress.step("validate");
            validateOutput();
            captureHandlerArt();
            ExportProgress.step("done");
            writeStatus(Phase.COMPLETE, "Export completed and outputs validated", null);
          } catch (Throwable error) {
            fail("Exporter failed", error);
            return;
          }
          exitClient(0);
        }
      },
      "NESQL unattended export"
    );
    exportThread.setDaemon(false);
    exportThread.start();
  }

  /** The dataset is complete without the artwork, so a failure is only reported. */
  private void captureHandlerArt() throws InterruptedException {
    ExportProgress.step("handler-art");
    CountDownLatch drawn = new CountDownLatch(1);
    minecraft.func_152344_a(() -> {
      try {
        BrowserNeiHandlerArt.capture();
      } catch (Throwable error) {
        ExportProgress.problem("NEI handler artwork", error);
      } finally {
        drawn.countDown();
      }
    });
    drawn.await();
  }

  private void validateOutput() throws IOException {
    File minecraftDirectory = (File) FMLInjectionData.data()[6];
    File repository = new File(new File(minecraftDirectory, "nesql"), repositoryName);
    requireNonEmpty(new File(repository, "nesql-db.script"));
    requireNonEmpty(new File(repository, "image.zip"));
    requireNonEmpty(new File(repository, "browser-nei-special.json"));
    requireNonEmpty(new File(repository, "browser-quest-items.json"));
  }

  private static void requireNonEmpty(File file) throws IOException {
    if (!file.isFile() || file.length() == 0L) {
      throw new IOException("Missing or empty export output: " + file.getAbsolutePath());
    }
  }

  private synchronized void fail(String message, Throwable error) {
    Logger.MOD.error(message, error);
    writeStatus(Phase.FAILED, message, error);
    exitClient(ExportProgress.EXIT_FAILED);
  }

  /**
   * Exits the disposable automation JVM without invoking Minecraft.shutdown().
   * GTNH intercepts that method with an interactive SDL confirmation dialog,
   * which would leave an otherwise successful unattended export blocked.
   */
  private void exitClient(int code) {
    ExportProgress.finish();
    // Outputs and status are on disk. Shutdown hooks of 300 mods are not worth
    // waiting for, and some of them open dialogs.
    FMLCommonHandler.instance().exitJava(code, true);
  }

  private synchronized void writeStatus(Phase nextPhase, String message, Throwable error) {
    phase = nextPhase;
    File parent = statusFile.getParentFile();
    File temporary = new File(parent, statusFile.getName() + ".tmp");
    String errorText = error == null ? null : stackTrace(error);
    String json =
      "{\n" +
      "  \"schemaVersion\": 1,\n" +
      "  \"phase\": \"" +
      nextPhase.name().toLowerCase() +
      "\",\n" +
      "  \"updatedAt\": \"" +
      Instant.now().toString() +
      "\",\n" +
      "  \"repository\": \"" +
      escape(repositoryName) +
      "\",\n" +
      "  \"world\": \"" +
      escape(worldName) +
      "\",\n" +
      "  \"worldSeed\": " +
      worldSeed +
      ",\n" +
      "  \"neiItemCount\": " +
      ItemList.items.size() +
      ",\n" +
      "  " +
      ExportProgress.report() +
      ",\n" +
      "  \"message\": \"" +
      escape(message) +
      "\"" +
      (errorText == null ? "\n" : ",\n  \"error\": \"" + escape(errorText) + "\"\n") +
      "}\n";
    try {
      if (parent != null) Files.createDirectories(parent.toPath());
      Files.write(temporary.toPath(), json.getBytes(StandardCharsets.UTF_8));
      try {
        Files.move(
          temporary.toPath(),
          statusFile.toPath(),
          StandardCopyOption.ATOMIC_MOVE,
          StandardCopyOption.REPLACE_EXISTING
        );
      } catch (IOException unsupportedAtomicMove) {
        Files.move(temporary.toPath(), statusFile.toPath(), StandardCopyOption.REPLACE_EXISTING);
      }
    } catch (IOException statusError) {
      Logger.MOD.error("Could not write unattended export status " + statusFile, statusError);
    }
  }

  private static String safeName(String value, String label) {
    String trimmed = value.trim();
    if (!SAFE_NAME.matcher(trimmed).matches()) {
      throw new IllegalArgumentException("Unsafe unattended export " + label + " name: " + value);
    }
    return trimmed;
  }

  private static long parseSeed(String value) {
    try {
      return Long.parseLong(value.trim());
    } catch (NumberFormatException error) {
      throw new IllegalArgumentException("Invalid unattended export world seed: " + value, error);
    }
  }

  private static String stackTrace(Throwable error) {
    StringBuilder result = new StringBuilder(error.toString());
    for (StackTraceElement element : error.getStackTrace()) {
      result.append("\n\tat ").append(element.toString());
    }
    Throwable cause = error.getCause();
    if (cause != null && cause != error) {
      result.append("\nCaused by: ").append(stackTrace(cause));
    }
    return result.toString();
  }

  private static String escape(String value) {
    return value
      .replace("\\", "\\\\")
      .replace("\"", "\\\"")
      .replace("\r", "\\r")
      .replace("\n", "\\n")
      .replace("\t", "\\t");
  }
}
