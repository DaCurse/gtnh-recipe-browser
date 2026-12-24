import { describe, expect, it, vi } from 'vitest';
import { viewGestures } from '../src/lib/multiblocks/pointerGestures';

function view(pointerType = 'mouse') {
  const node = Object.assign(new EventTarget(), { setPointerCapture() {}, focus() {} });
  const handlers = {
    rotate: vi.fn(),
    pan: vi.fn(),
    zoom: vi.fn(),
    press: vi.fn(),
    hover: vi.fn(),
    leave: vi.fn(),
    reset: vi.fn(),
  };
  viewGestures(node as unknown as HTMLElement, handlers);
  const send = (type: string, clientX: number, clientY: number, time: number) => {
    const event = new Event(type, { cancelable: true });
    for (const [key, value] of Object.entries({
      ...{ pointerId: 1, pointerType, button: 0, shiftKey: false, clientX, clientY },
      timeStamp: time,
    }))
      Object.defineProperty(event, key, { value });
    node.dispatchEvent(event);
  };
  const press = (x: number, y: number, time: number) => {
    send('pointerdown', x, y, time);
    send('pointerup', x, y, time);
  };
  return { handlers, send, press };
}

describe('gestures of the 3D view', () => {
  it('resets the view on two quick presses in one place', () => {
    const { handlers, press } = view();
    press(100, 100, 1000);
    press(102, 101, 1200);
    expect(handlers.press).toHaveBeenCalledTimes(1);
    expect(handlers.reset).toHaveBeenCalledTimes(1);
  });

  it('selects both blocks that are pressed quickly one after the other', () => {
    const { handlers, press } = view();
    press(100, 100, 1000);
    press(140, 100, 1200);
    expect(handlers.press).toHaveBeenCalledTimes(2);
    expect(handlers.reset).not.toHaveBeenCalled();
  });

  it('allows a finger to miss by a little', () => {
    const { handlers, press } = view('touch');
    press(100, 100, 1000);
    press(115, 105, 1200);
    expect(handlers.reset).toHaveBeenCalledTimes(1);
  });

  it('turns the view with a drag, which is no press', () => {
    const { handlers, send } = view();
    send('pointerdown', 100, 100, 1000);
    send('pointermove', 130, 100, 1050);
    send('pointerup', 130, 100, 1100);
    expect(handlers.rotate).toHaveBeenCalledWith(30, 0);
    expect(handlers.press).not.toHaveBeenCalled();
  });
});
