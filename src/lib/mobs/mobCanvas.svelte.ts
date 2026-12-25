import { untrack } from 'svelte';
import type { Attachment } from 'svelte/attachments';
import { devicePixelRatio } from 'svelte/reactivity/window';
import type { MobModel } from './mobFormat';
import { useMob } from './mobRenderer';
import type { MobView } from './mobView';

const SHARPEST = 3;

/**
 * Draws a mob for as long as it is on the screen: when it looks different, or all the time while
 * `turns` says so.
 */
export function mobCanvas(
  model: MobModel,
  look: (time: number, canvas: HTMLCanvasElement) => MobView,
  turns: () => boolean,
): Attachment<HTMLCanvasElement> {
  return (canvas) => {
    const figure = useMob(model);
    let frame = 0;
    let rest: ReturnType<typeof setTimeout> | undefined;
    let onScreen = false;
    const draw = (time = performance.now()) => {
      cancelAnimationFrame(frame);
      clearTimeout(rest);
      if (!onScreen) return;
      const scale = Math.min(devicePixelRatio.current ?? 1, SHARPEST);
      const width = Math.max(1, Math.round(canvas.clientWidth * scale));
      const height = Math.max(1, Math.round(canvas.clientHeight * scale));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const wait = figure.draw(canvas, look(time, canvas));
      if (!turns()) return;
      const next = () => (frame = requestAnimationFrame(draw));
      if (wait) rest = setTimeout(next, wait);
      else next();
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
      clearTimeout(rest);
      figure.stop();
    };
  };
}
