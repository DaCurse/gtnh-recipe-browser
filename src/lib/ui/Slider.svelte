<script lang="ts">
  let {
    value,
    min,
    max,
    label,
    text,
    title,
    change,
  }: {
    value: number;
    min: number;
    max: number;
    label: string;
    /** The value as the button shows it. */
    text: string;
    title?: string;
    change: (value: number) => void;
  } = $props();

  const share = $derived(max > min ? (value - min) / (max - min) : 1);

  /** How far a mouse wheel scrolls in one step. */
  const STEP = 100;
  /** Scrolling changes the value by one, as in the game. */
  function scroll(node: HTMLElement) {
    let scrolled = 0;
    const wheel = (event: WheelEvent) => {
      const { deltaY, deltaMode } = event;
      // The page's own zoom, and its scrolling at the end of the slider.
      if (event.ctrlKey || !deltaY || value === (deltaY < 0 ? max : min)) return;
      event.preventDefault();
      if (scrolled * deltaY < 0) scrolled = 0;
      // Touchpads scroll in many small parts.
      scrolled += deltaMode || Math.abs(deltaY) > STEP / 2 ? Math.sign(deltaY) * STEP : deltaY;
      if (Math.abs(scrolled) < STEP) return;
      scrolled = 0;
      change(value - Math.sign(deltaY));
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }
</script>

<label class="slider" {title} {@attach scroll}>
  <input
    type="range"
    {min}
    {max}
    {value}
    aria-label={label}
    aria-valuetext={text}
    oninput={(event) => change(event.currentTarget.valueAsNumber)}
  />
  <span class="knob" style:left={`calc((100% - 16px) * ${share})`} aria-hidden="true"></span>
  <span class="text" aria-hidden="true">{label}: {text}</span>
</label>

<style>
  .slider {
    position: relative;
    display: block;
    height: 40px;
    min-width: 0;
    border: 4px solid transparent;
    border-image: url('/assets/machine-ui/button-disabled.png') 2 fill / 4px / 0 stretch;
    box-sizing: border-box;
    image-rendering: pixelated;
    cursor: pointer;
  }
  input {
    position: absolute;
    inset: -4px;
    width: calc(100% + 8px);
    height: 40px;
    margin: 0;
    opacity: 0;
    cursor: pointer;
    /* Dragging sideways moves the knob, up and down still scrolls the page. */
    touch-action: pan-y;
  }
  .knob {
    position: absolute;
    top: -4px;
    width: 16px;
    height: 40px;
    border: 4px solid transparent;
    border-image: url('/assets/machine-ui/button-normal.png') 2 fill / 4px / 0 stretch;
    box-sizing: border-box;
    pointer-events: none;
  }
  .text {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    overflow: hidden;
    color: var(--neutral-87);
    font: 400 14px/20px var(--font-pixel);
    text-shadow: 1px 1px var(--neutral-25);
    white-space: nowrap;
    pointer-events: none;
  }
  .slider:hover .text,
  input:focus-visible ~ .text {
    color: var(--color-selected);
  }
  input:focus-visible ~ .knob {
    outline: 2px solid var(--color-focus);
  }
  @media (max-width: 800px) {
    .slider,
    input,
    .knob {
      height: 44px;
    }
  }
</style>
