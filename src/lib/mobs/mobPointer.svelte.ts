import { on } from 'svelte/events';
import { createSubscriber } from 'svelte/reactivity';

let place: { x: number; y: number } | undefined;
const follow = createSubscriber((update) =>
  on(window, 'pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    place = { x: event.clientX, y: event.clientY };
    update();
  }),
);

/** Where the mouse is in the window. Mobs look at it. */
export function mousePlace(): { x: number; y: number } | undefined {
  follow();
  return place;
}
