<script lang="ts">
  import type { Snippet } from 'svelte';
  import { markGuide, trackEvent } from '../analytics';
  import CloseIcon from './CloseIcon.svelte';
  /** One step of a guide. It points at an element and follows it, and hides while it is gone. */
  let {
    guide,
    target,
    title,
    step,
    steps,
    next,
    close,
    children,
  }: {
    /** Name of the guide in analytics. */
    guide: string;
    /** Selector of the element. */
    target: string;
    title: string;
    step: number;
    steps: number;
    next: () => void;
    close: () => void;
    children: Snippet;
  } = $props();

  const EDGE = 12;
  /** Room for the arrow and the frame around the element. */
  const GAP = 16;
  /** The page header stays visible. */
  const HEADER = 60;
  let anchor = $state.raw<DOMRect>();
  let viewport = $state(0);
  let viewportHeight = $state(0);
  let width = $state(0);
  let height = $state(0);

  $effect(() => {
    const selector = target;
    let frame = 0;
    let shown = false;
    let scrolled = false;
    const follow = () => {
      const element = document.querySelector(selector);
      // On phones, the page that isn't open is only hidden.
      const rect = element?.getClientRects().length ? element.getBoundingClientRect() : undefined;
      if (rect && !shown) {
        shown = true;
        trackEvent('guide_step_viewed', { guide, step });
      }
      if (element && rect && height && !scrolled) {
        scrolled = true;
        if (rect.top < HEADER + height + GAP + EDGE || rect.bottom > innerHeight - EDGE)
          element.scrollIntoView({ block: 'center' });
      }
      if (JSON.stringify(rect) !== JSON.stringify(anchor)) anchor = rect;
      frame = requestAnimationFrame(follow);
    };
    // Outside the effect, which must not start over whenever the element moves.
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  });
  const visible = $derived(anchor !== undefined);
  $effect(() => (visible ? markGuide(guide) : undefined));

  function finish() {
    trackEvent('guide_finished', { guide, step, completed: step === steps });
  }

  const place = $derived.by(() => {
    if (!anchor) return;
    const middle = anchor.left + anchor.width / 2;
    const left = Math.max(EDGE, Math.min(middle - width / 2, viewport - width - EDGE));
    const above = anchor.top - GAP - height;
    const below = above < HEADER;
    // Next to a large element there may be no room. The bubble then covers its end.
    const under = Math.min(anchor.bottom + GAP, viewportHeight - height - EDGE);
    return { left, top: below ? under : above, arrow: middle - left, below };
  });
</script>

<svelte:window bind:innerWidth={viewport} bind:innerHeight={viewportHeight} />
{#if anchor && place}
  <div
    class="target"
    style:left={`${anchor.left}px`}
    style:top={`${anchor.top}px`}
    style:width={`${anchor.width}px`}
    style:height={`${anchor.height}px`}
  ></div>
  <aside
    class="bubble window-frame"
    class:below={place.below}
    aria-label={title}
    style:left={`${place.left}px`}
    style:top={`${place.top}px`}
    style:--arrow={`${place.arrow}px`}
    bind:offsetWidth={width}
    bind:offsetHeight={height}
  >
    <button
      class="close"
      aria-label="Close"
      onclick={() => {
        finish();
        close();
      }}><CloseIcon /></button
    >
    <div role="status">
      <h2>{title}</h2>
      <p>{@render children()}</p>
    </div>
    <footer>
      <small>{step} of {steps}</small>
      <button
        class="mc-button"
        onclick={() => {
          if (step === steps) finish();
          next();
        }}>{step === steps ? 'Got it' : 'Next'}</button
      >
    </footer>
  </aside>
{/if}

<style>
  .target,
  .bubble {
    position: fixed;
    z-index: 41;
  }
  .target {
    outline: 2px solid var(--color-focus);
    outline-offset: 3px;
    pointer-events: none;
  }
  .bubble {
    width: min(320px, calc(100% - 24px));
    padding: 12px;
  }
  .bubble::after {
    content: '';
    position: absolute;
    left: calc(var(--arrow) - 9px);
    bottom: -9px;
    width: 14px;
    height: 14px;
    border: solid var(--color-outline);
    border-width: 0 2px 2px 0;
    background: var(--color-surface);
    transform: rotate(45deg);
  }
  .below::after {
    top: -9px;
    bottom: auto;
    border-width: 2px 0 0 2px;
  }
  .close {
    position: absolute;
    top: 2px;
    right: 2px;
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border: 0;
    background: none;
    color: var(--color-text-muted);
    cursor: pointer;
  }
  .close:hover {
    color: var(--color-text);
  }
  h2 {
    margin: 0 32px 0 0;
    font: 400 18px/24px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  p {
    margin: 6px 0 12px;
    font-size: var(--text-base);
    line-height: 1.5;
  }
  footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  small {
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
  }
  footer button {
    min-width: 110px;
  }
</style>
