import { getContext, setContext } from 'svelte';
import type { CatalogEntry } from '../types';
import { completeGesture } from './itemTouch.svelte';

interface ItemPlace {
  key: string;
  name: string;
}
/** How an item got to a place. */
type PlacedBy = 'drag' | 'menu';
interface DraggedItem {
  entry: CatalogEntry;
  x: number;
  y: number;
  /** The place under the pointer. */
  over?: string;
}

const placesContext = Symbol('item-places');
const DRAG_DISTANCE = 6;

/** Letting go of a dragged item counts as a click, which would open it. */
function swallowClick(): void {
  const swallow = (event: MouseEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener('click', swallow, true);
  const release = () => setTimeout(() => window.removeEventListener('click', swallow, true));
  window.addEventListener('pointerup', release, { once: true });
  window.addEventListener('pointercancel', release, { once: true });
}

/**
 * Where a page can put the items that it shows, such as the inputs of a recipe chain. A mouse
 * drags them onto an element with `data-item-place`. Touch has buttons in the menu of an item.
 */
export class ItemPlaces {
  dragged = $state.raw<DraggedItem>();
  #list: () => readonly ItemPlace[];
  #put: (place: string, id: string, by: PlacedBy) => void;

  constructor(
    list: () => readonly ItemPlace[],
    put: (place: string, id: string, by: PlacedBy) => void,
  ) {
    this.#list = list;
    this.#put = put;
  }

  get list(): readonly ItemPlace[] {
    return this.#list();
  }

  /** What the tooltip of an item adds to its other mouse actions. */
  get hint(): string {
    return this.list.length ? 'Drag: Add to search' : '';
  }

  put(place: string, id: string, by: PlacedBy): void {
    this.#put(place, id, by);
  }

  drag = (node: HTMLElement, initial: { entry?: CatalogEntry; started: () => void }) => {
    let options = initial;
    let pointer: { id: number; x: number; y: number; entry: CatalogEntry } | undefined;
    const stop = () => {
      pointer = undefined;
      this.dragged = undefined;
      node.style.cursor = '';
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', stop);
      window.removeEventListener('keydown', escape, true);
    };
    const down = (event: PointerEvent) => {
      const { entry } = options;
      if (!entry || event.pointerType === 'touch' || event.button !== 0 || !this.list.length)
        return;
      stop();
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, entry };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', stop);
      window.addEventListener('blur', stop);
      window.addEventListener('keydown', escape, true);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointer?.id) return;
      const { clientX: x, clientY: y } = event;
      if (!this.dragged) {
        if (Math.hypot(x - pointer.x, y - pointer.y) < DRAG_DISTANCE) return;
        // Keeps the other slots quiet while the item passes over them.
        node.setPointerCapture(event.pointerId);
        node.style.cursor = 'grabbing';
        swallowClick();
        options.started();
      }
      const place = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-item-place]');
      this.dragged = { entry: pointer.entry, x, y, over: place?.dataset.itemPlace };
    };
    const up = (event: PointerEvent) => {
      if (event.pointerId !== pointer?.id) return;
      const dragged = this.dragged;
      stop();
      if (!dragged?.over) return;
      completeGesture('dragged');
      this.put(dragged.over, dragged.entry.id, 'drag');
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !this.dragged) return;
      event.stopImmediatePropagation();
      stop();
    };
    const preventNativeDrag = (event: DragEvent) => event.preventDefault();
    node.addEventListener('pointerdown', down);
    node.addEventListener('dragstart', preventNativeDrag);
    return {
      update(next: typeof initial) {
        options = next;
      },
      destroy() {
        if (pointer) stop();
        node.removeEventListener('pointerdown', down);
        node.removeEventListener('dragstart', preventNativeDrag);
      },
    };
  };
}

export function provideItemPlaces(places: ItemPlaces): void {
  setContext(placesContext, places);
}

const NOWHERE = new ItemPlaces(
  () => [],
  () => {},
);

export const useItemPlaces = (): ItemPlaces =>
  getContext<ItemPlaces | undefined>(placesContext) ?? NOWHERE;
