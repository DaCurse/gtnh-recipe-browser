<script lang="ts">
  import { on } from 'svelte/events';
  import { prefersReducedMotion } from 'svelte/motion';
  import type { InfoMob, MobModel } from './mobFormat';
  import { mobCanvas } from './mobCanvas.svelte';
  import { mousePlace } from './mobPointer.svelte';
  import { useMobSource } from './mobSource';
  import { INFO_BOX, INFO_ZOOM, infoMouse, infoView } from './mobView';
  import NoModel from './NoModel.svelte';

  // MobUtils.renderMobPreview: the mob looks at the mouse, and the wheel zooms.
  // Without a mouse it looks ahead, a finger or the arrow keys turn it, and two fingers zoom.
  let { mob, name }: { mob: InfoMob; name: string } = $props();

  /** GUI pixels that an arrow key moves what the mob looks at, and how far it goes. */
  const KEY_STEP = 20;
  const FARTHEST = 400;
  const OUTFIT_MILLISECONDS = 1000;
  const KEYS: Record<string, [left: number, above: number]> = {
    ArrowLeft: [KEY_STEP, 0],
    ArrowRight: [-KEY_STEP, 0],
    ArrowUp: [0, KEY_STEP],
    ArrowDown: [0, -KEY_STEP],
  };

  const style = Object.entries(INFO_BOX)
    .map(([side, length]) => `${side}: calc(${length} * var(--unit))`)
    .join(';');

  const source = useMobSource();
  let box = $state<HTMLElement>();
  let seen = $state(false);
  let onScreen = $state(false);
  let undrawable = $state(false);
  let attempt = $state(0);
  let zoom = $state(1);
  /** What the mob looks at once a finger or a key has turned it, until the mouse moves. */
  let turned = $state.raw<{ look: [left: number, above: number]; mouse: unknown }>();
  type Place = { x: number; y: number };
  let drag: (Place & { look: [number, number] }) | undefined;
  /** The box is small, so the second finger may be next to it. */
  const fingers = new Map<number, Place>();
  let pinch: { apart: number; zoom: number } | undefined;
  let outfit = $state(0);

  const models = $derived.by(() => {
    void attempt;
    const dataset = source?.();
    return seen && dataset
      ? Promise.all(mob.parts.map((part) => dataset.optionalPart<MobModel>(part)))
      : undefined;
  });

  const clamp = (value: number) => Math.max(-FARTHEST, Math.min(FARTHEST, value));

  function look(canvas: HTMLElement): [number, number] {
    const mouse = mousePlace();
    if (turned && turned.mouse === mouse) return turned.look;
    if (!mouse) return [0, 0];
    const { left, top, width } = canvas.getBoundingClientRect();
    const unit = width / INFO_BOX.width;
    return infoMouse(
      INFO_BOX.left + (mouse.x - left) / unit,
      INFO_BOX.top + (mouse.y - top) / unit,
    );
  }
  const turnTo = (left: number, above: number) =>
    (turned = { look: [clamp(left), clamp(above)], mouse: mousePlace() });
  function zoomTo(next: number) {
    zoom = Math.max(INFO_ZOOM.min, Math.min(INFO_ZOOM.max, Math.round(next * 100) / 100));
  }
  const zoomBy = (steps: number) => zoomTo(zoom + steps * INFO_ZOOM.step);

  function onkeydown(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey || !box || event.target !== box) return;
    const way = KEYS[event.key];
    if (way) {
      const [left, above] = look(box);
      turnTo(left + way[0], above + way[1]);
    } else if (event.key === '+' || event.key === '=') zoomBy(1);
    else if (event.key === '-') zoomBy(-1);
    else if (event.key === 'Enter') {
      turnTo(0, 0);
      zoom = 1;
    } else return;
    event.preventDefault();
  }
  function onwheel(event: WheelEvent) {
    // With Ctrl the browser zooms the page.
    if (event.ctrlKey || !event.deltaY) return;
    event.preventDefault();
    zoomBy(event.deltaY < 0 ? 1 : -1);
  }
  function apart(): number {
    const [one, other] = [...fingers.values()] as [Place, Place];
    return Math.max(1, Math.hypot(one.x - other.x, one.y - other.y));
  }
  /** One finger turns the mob from where it is now, and two zoom. */
  function takeHold() {
    const [finger] = fingers.values();
    drag = fingers.size === 1 && box ? { ...finger!, look: look(box) } : undefined;
    pinch = fingers.size === 2 ? { apart: apart(), zoom } : undefined;
  }
  function onpointerdown(event: PointerEvent) {
    if (event.pointerType !== 'touch' || fingers.size > 1) return;
    if (!fingers.size && !box?.contains(event.target as Node)) return;
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    takeHold();
  }
  function onpointermove(event: PointerEvent) {
    if (!fingers.has(event.pointerId)) return;
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch) zoomTo((pinch.zoom * apart()) / pinch.apart);
    if (!drag || !box) return;
    const unit = box.clientWidth / INFO_BOX.width;
    turnTo(
      drag.look[0] - (event.clientX - drag.x) / unit,
      drag.look[1] - (event.clientY - drag.y) / unit,
    );
  }
  function letGo(event: PointerEvent) {
    if (fingers.delete(event.pointerId)) takeHold();
  }

  $effect(() => {
    if (!box) return;
    const visible = new IntersectionObserver((entries) => {
      onScreen = entries.at(-1)!.isIntersecting;
      seen ||= onScreen;
    });
    visible.observe(box);
    // Two fingers would also scroll the page.
    const stay = on(
      box,
      'touchmove',
      (event) => {
        if (pinch && event.cancelable) event.preventDefault();
      },
      { passive: false },
    );
    return () => {
      visible.disconnect();
      stay();
    };
  });
  $effect(() => {
    if (mob.parts.length < 2 || !onScreen || prefersReducedMotion.current) return;
    const timer = setInterval(
      () => (outfit = Math.floor(Math.random() * mob.parts.length)),
      OUTFIT_MILLISECONDS,
    );
    return () => clearInterval(timer);
  });
</script>

<svelte:window {onpointerdown} {onpointermove} onpointerup={letGo} onpointercancel={letGo} />

{#if undrawable}
  <div class="preview" role="img" aria-label={name} {style}><NoModel /></div>
{:else if mob.parts.length}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    bind:this={box}
    class="preview"
    role="application"
    aria-label={`${name}. Arrow keys turn it, plus and minus zoom, and Enter makes it look ahead again.`}
    tabindex="0"
    {style}
    {onkeydown}
    {onwheel}
  >
    {#if models}
      {#await models then loaded}
        {@const model = loaded[outfit % loaded.length]}
        {#if model}
          <canvas
            {@attach mobCanvas(
              model,
              (_, canvas) => infoView(mob, look(canvas), zoom),
              () => false,
              () => (undrawable = true),
            )}
          ></canvas>
        {/if}
      {:catch}
        <button class="mc-button small" onclick={() => attempt++}>Try again</button>
      {/await}
    {/if}
  </div>
{/if}

<style>
  .preview {
    position: absolute;
    display: flex;
    align-items: center;
    justify-content: center;
    /* A finger scrolls the page up and down, and turns the mob to the side. */
    touch-action: pan-y;
  }
  .preview:focus-visible {
    outline: 2px solid var(--color-focus);
  }
  canvas {
    width: 100%;
    height: 100%;
  }
</style>
