interface GestureHandlers {
  rotate: (x: number, y: number) => void;
  pan: (x: number, y: number) => void;
  /** Above 1 moves away. */
  zoom: (factor: number) => void;
  /** A click or tap. */
  press: (event: PointerEvent) => void;
  hover: (event: PointerEvent) => void;
  leave: () => void;
  reset: () => void;
}

/** Further than this is a drag. */
const DRAG = 5;
const DOUBLE_PRESS = 350;

/**
 * Mouse: the left button turns, the others move, the wheel zooms. Touch: one
 * finger turns, two move and zoom. Without a drag, any of them is a press.
 */
export function viewGestures(node: HTMLElement, handlers: GestureHandlers): () => void {
  const pointers = new Map<number, { x: number; y: number }>();
  let travelled = 0;
  let turning = true;
  let lastPress = 0;

  const middle = () => {
    const [first, second] = [...pointers.values()];
    if (!first || !second) return undefined;
    return {
      x: (first.x + second.x) / 2,
      y: (first.y + second.y) / 2,
      apart: Math.hypot(first.x - second.x, first.y - second.y),
    };
  };
  const down = (event: PointerEvent) => {
    if (!pointers.size) {
      travelled = 0;
      turning = event.button === 0 && !event.shiftKey;
    } else travelled = DRAG;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    node.setPointerCapture(event.pointerId);
    node.focus({ preventScroll: true });
    event.preventDefault();
  };
  const move = (event: PointerEvent) => {
    const pointer = pointers.get(event.pointerId);
    if (!pointer) {
      if (event.pointerType !== 'touch') handlers.hover(event);
      return;
    }
    const before = middle();
    const x = event.clientX - pointer.x;
    const y = event.clientY - pointer.y;
    travelled += Math.hypot(x, y);
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    if (travelled < DRAG) return;
    const after = middle();
    if (before && after) {
      handlers.pan(after.x - before.x, after.y - before.y);
      if (before.apart && after.apart) handlers.zoom(before.apart / after.apart);
    } else if (turning) handlers.rotate(x, y);
    else handlers.pan(x, y);
  };
  const up = (event: PointerEvent) => {
    if (!pointers.delete(event.pointerId) || pointers.size || travelled >= DRAG) return;
    if (event.type === 'pointercancel') return;
    if (event.timeStamp - lastPress < DOUBLE_PRESS && event.button === 0) {
      lastPress = 0;
      handlers.reset();
      return;
    }
    lastPress = event.timeStamp;
    handlers.press(event);
  };
  const wheel = (event: WheelEvent) => {
    event.preventDefault();
    const pixels = event.deltaMode === 0 ? event.deltaY : event.deltaY * 33;
    handlers.zoom(Math.exp(Math.max(-200, Math.min(200, pixels)) * 0.0015));
  };
  // A finger leaves whenever it lifts, which is when its tooltip should appear.
  const leave = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') handlers.leave();
  };
  const menu = (event: Event) => event.preventDefault();
  const listeners = [
    ['pointerdown', down],
    ['pointermove', move],
    ['pointerup', up],
    ['pointercancel', up],
    ['pointerleave', leave],
    ['wheel', wheel],
    ['contextmenu', menu],
  ] as Array<[string, EventListener]>;
  for (const [name, listener] of listeners)
    node.addEventListener(name, listener, { passive: false });
  return () => {
    for (const [name, listener] of listeners) node.removeEventListener(name, listener);
  };
}
