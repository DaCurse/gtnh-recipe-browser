package com.github.dcysteine.nesql.exporter.main;

import java.util.HashMap;
import java.util.Map;

/**
 * Item searches that found nothing while multiblocks are recorded. NEI's list
 * stays the same, so a filter that holds the same finds nothing again.
 */
public final class FailedSearches {

  private static final int NEVER = -1;

  /** How often each was asked for again, or NEVER if one found something later. */
  private static final Map<Object, Integer> USES = new HashMap<>();
  private static boolean active;
  private static Object searched;

  private FailedSearches() {}

  /** Only the thread that records may ask, and only while it does. */
  static void setActive(boolean value) {
    active = value;
    searched = null;
  }

  static void clear() {
    USES.clear();
    setActive(false);
  }

  public static boolean isKnown(Object filter) {
    searched = null;
    if (!active || !BrowserMultiblockCapture.onClientThread()) return false;
    searched = ContentKey.ofData(filter);
    if (searched == null) return false;
    Integer uses = USES.get(searched);
    if (uses == null || uses == NEVER) return false;
    USES.put(searched, uses + 1);
    // Some are searched again to compare.
    return !BrowserMultiblockCapture.isPowerOfTwo(uses);
  }

  public static void finished(boolean empty) {
    if (searched == null) return;
    Integer uses = USES.get(searched);
    if (uses == null) USES.put(searched, empty ? 1 : NEVER);
    else if (!empty && uses != NEVER) {
      USES.put(searched, NEVER);
      ExportProgress.problem(
        "items for a multiblock",
        new IllegalStateException("A search that found nothing before found something")
      );
    }
    searched = null;
  }
}
