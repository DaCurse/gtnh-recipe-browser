import { untrack } from 'svelte';
import type { DatasetRepository } from '../dataset/dataset';
import { loadMultiblocks, type MultiblockRepository } from './repository';

const NONE: ReadonlyMap<string, string> = new Map();

export type Multiblocks = ReturnType<typeof useMultiblocks>;

/** The multiblocks of the open version, which load a moment after it. */
export function useMultiblocks(
  dataset: () => DatasetRepository | null,
  /** Changes when the visitor moves on, which is a chance to try a failed load again. */
  place: () => unknown,
) {
  let repository = $state.raw<MultiblockRepository>();
  /** The load has ended, one way or the other. */
  let ready = $state(false);
  let error = $state('');
  let attempt = $state(0);

  $effect(() => {
    place();
    untrack(() => {
      if (error) attempt++;
    });
  });
  $effect(() => {
    void attempt;
    const source = dataset();
    let cancelled = false;
    repository = undefined;
    ready = false;
    error = '';
    if (!source) return;
    loadMultiblocks(
      (key) => source.optionalPart(key),
      (id) => source.catalogEntriesById.get(id)?.name,
    ).then(
      (loaded) => {
        if (cancelled) return;
        repository = loaded;
        ready = true;
      },
      (reason: unknown) => {
        if (cancelled) return;
        error = reason instanceof Error ? reason.message : String(reason);
        ready = true;
      },
    );
    return () => {
      cancelled = true;
    };
  });

  return {
    get repository() {
      return repository;
    },
    /** The items that open a multiblock of their own, with the tab it has. */
    get controllers() {
      return repository?.controllers ?? NONE;
    },
    get ready() {
      return ready;
    },
    get error() {
      return error;
    },
    retry() {
      attempt++;
    },
  };
}
