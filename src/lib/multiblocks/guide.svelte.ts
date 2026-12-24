import { untrack } from 'svelte';
import { markGuide, trackEvent } from '../analytics';
import { shouldExplainMove } from '../dataset/renewal';
import { discover, discovered } from '../shell/featureDiscovery.svelte';

const GUIDE = 'multiblocks';
/** The Electric Blast Furnace is one of the first that everyone builds. */
const FIRST_MULTIBLOCK = 'i:gregtech:gt.blockmachines:1000';

interface GuidedApp {
  controllers: () => ReadonlyMap<string, string>;
  /** The item list is open, and no other message. */
  canStart: () => boolean;
  /** The list shows only multiblocks. */
  listed: () => boolean;
  /** A multiblock is open in 3D. */
  opened: () => boolean;
  /** Limits the list to multiblocks, or ends that. */
  list: (limited: boolean) => void;
  open: (id: string) => void;
}

export type MultiblockGuideState = ReturnType<typeof useMultiblockGuide>;

/** Tells once that NEI's multiblock tab is here, and leads to it. */
export function useMultiblockGuide(app: GuidedApp) {
  /** From 1 to 4. 0 while there is no guide. */
  let step = $state(0);
  /** The filter is the guide's choice, not the visitor's. */
  let limited = false;
  const example = $derived.by(() => {
    if (!step) return undefined;
    const controllers = app.controllers();
    return controllers.has(FIRST_MULTIBLOCK) ? FIRST_MULTIBLOCK : controllers.keys().next().value;
  });

  function finish() {
    discover('multiblocks');
    step = 0;
    if (limited && app.listed()) app.list(false);
    limited = false;
  }

  $effect(() => {
    if (step || discovered.multiblocks || !app.controllers().size || !app.canStart()) return;
    let cancelled = false;
    // One message at a time: what became of old data comes first.
    void shouldExplainMove().then((other) => {
      if (!cancelled && !other) step = 1;
    });
    return () => {
      cancelled = true;
    };
  });
  // Visitors can also choose the filter and a multiblock themselves, or leave.
  $effect(() => {
    const listed = app.listed();
    const opened = app.opened();
    untrack(() => {
      if (!step) {
        if (opened) discover('multiblocks');
      } else if (opened) step = Math.max(step, 3);
      else if (step < 3) step = listed ? 2 : 1;
      else {
        trackEvent('guide_finished', { guide: GUIDE, step, completed: false });
        finish();
      }
    });
  });
  // The tab opens before its bubble has something to point at.
  $effect(() => (step && app.opened() ? markGuide(GUIDE) : undefined));

  return {
    name: GUIDE,
    get step() {
      return step;
    },
    /** The multiblock that the guide shows. */
    get example() {
      return example;
    },
    next() {
      // Whoever leaves halfway has seen it too.
      discover('multiblocks');
      if (step === 1) {
        limited = true;
        app.list(true);
      } else if (step === 2) app.open(example!);
      else if (step === 3) step = 4;
      else finish();
    },
    finish,
  };
}
