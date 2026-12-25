import { untrack } from 'svelte';
import type { Attachment } from 'svelte/attachments';
import { devicePixelRatio } from 'svelte/reactivity/window';
import type { MobModel } from './mobFormat';
import { useMob } from './mobRenderer';
import type { MobView } from './mobView';

const SHARPEST = 3;

/**
 * Draws a mob for as long as it is on the screen: when it looks different, or all the time while
 * `turns` says so. Without WebGL 2 it tells `failed`.
 */
export function mobCanvas(
  model: MobModel,
  look: (time: number, canvas: HTMLCanvasElement) => MobView,
  turns: () => boolean,
  failed: () => void,
): Attachment<HTMLCanvasElement> {
  return (canvas) => {
    const figure = useMob(model);
    let frame = 0;
    let onScreen = false;
    const draw = (time = performance.now()) => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!onScreen) return;
      const scale = Math.min(devicePixelRatio.current ?? 1, SHARPEST);
      const width = Math.max(1, Math.round(canvas.clientWidth * scale));
      const height = Math.max(1, Math.round(canvas.clientHeight * scale));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      try {
        figure.draw(canvas, look(time, canvas));
      } catch {
        untrack(failed);
        return;
      }
      if (turns()) frame = requestAnimationFrame(draw);
    };
    const resize = new ResizeObserver(() => draw());
    const visible = new IntersectionObserver((entries) => {
      onScreen = entries.at(-1)!.isIntersecting;
      draw();
    });
    $effect(() => {
      // What decides how the mob looks, also while it is out of view.
      void [devicePixelRatio.current, turns(), look(performance.now(), canvas)];
      untrack(draw);
    });
    resize.observe(canvas);
    visible.observe(canvas);
    return () => {
      resize.disconnect();
      visible.disconnect();
      cancelAnimationFrame(frame);
      figure.stop();
    };
  };
}
