<script lang="ts">
  import { flushSync } from 'svelte';
  import { parseSearchExpression } from './searchSyntax';
  import { normalize } from './searchNormalization';

  let {
    value = $bindable(),
    input = $bindable(),
    placeholder,
    label,
    correctedWords = new Set<string>(),
    autofocus = false,
  }: {
    value: string;
    input?: HTMLInputElement;
    placeholder: string;
    label: string;
    /** Normalized query words that a typo-tolerant search replaced. */
    correctedWords?: ReadonlySet<string>;
    autofocus?: boolean;
  } = $props();
  let textLayer: HTMLSpanElement;
  const spans = $derived(parseSearchExpression(value).spans);
  /** Split plain spans into words so corrected words can be marked without moving text. */
  function pieces(text: string, format: string): Array<{ text: string; typo: boolean }> {
    if (format || correctedWords.size === 0) return [{ text, typo: false }];
    return text
      .split(/(\s+)/)
      .filter(Boolean)
      .map((piece) => ({ text: piece, typo: correctedWords.has(normalize(piece)) }));
  }

  // Native caret scrolling can happen after input/selection events. Follow it
  // before paint while editing, without waiting for a reactive render cycle.
  function followInputScroll(node: HTMLInputElement) {
    let frame = 0;
    let paintedOffset: number | undefined;
    function paint() {
      const offset = node.scrollLeft;
      if (textLayer && offset !== paintedOffset) {
        textLayer.style.transform = `translateX(${-offset}px)`;
        paintedOffset = offset;
      }
    }
    function follow() {
      paint();
      frame = document.activeElement === node ? requestAnimationFrame(follow) : 0;
    }
    function start() {
      if (!frame) frame = requestAnimationFrame(follow);
    }
    node.addEventListener('focus', start);
    node.addEventListener('scroll', paint);
    const resize = new ResizeObserver(paint);
    resize.observe(node);
    paint();
    if (document.activeElement === node) start();
    return {
      destroy() {
        cancelAnimationFrame(frame);
        resize.disconnect();
        node.removeEventListener('focus', start);
        node.removeEventListener('scroll', paint);
      },
    };
  }

  function updateValue(event: Event) {
    const next = (event.currentTarget as HTMLInputElement).value;
    // Paint composition edits in the same event turn; never swap to plain text.
    flushSync(() => {
      value = next;
    });
  }
</script>

<div class="highlighted-search">
  <div class="paint" aria-hidden="true">
    <span class="text" bind:this={textLayer}
      >{#each spans as span, index (index)}<span class={span.format ? `fmt-${span.format}` : ''}
          >{#each pieces(span.text, span.format) as piece, pieceIndex (pieceIndex)}<span
              class:typo={piece.typo}>{piece.text}</span
            >{/each}</span
        >{/each}</span
    >
  </div>
  <input
    class="editor"
    bind:this={input}
    bind:value
    {placeholder}
    aria-label={label}
    autocomplete="off"
    autocapitalize="off"
    spellcheck="false"
    data-autofocus={autofocus || undefined}
    use:followInputScroll
    oninput={updateValue}
  />
</div>

<style>
  .highlighted-search {
    position: relative;
    flex: 1;
    min-width: 0;
    align-self: stretch;
    overflow: hidden;
    font-size: var(--text-base);
    line-height: 40px;
    font-kerning: none;
    font-variant-ligatures: none;
  }
  .paint {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    color: var(--color-text);
  }
  .text {
    display: block;
    width: max-content;
    white-space: pre;
    will-change: transform;
  }
  /* Decoration only, so the painted text keeps the same advance widths as the input. */
  .typo {
    text-decoration: underline dotted var(--color-warning);
    text-decoration-thickness: 1px;
    text-underline-offset: 3px;
  }
  .editor {
    display: block;
    position: relative;
    width: 100%;
    height: 100%;
    min-width: 0;
    padding: 0;
    margin: 0;
    border: 0;
    outline: 0;
    background: transparent;
    font: inherit;
    color: transparent;
    -webkit-text-fill-color: transparent;
    caret-color: var(--color-text);
  }
  .editor::placeholder {
    color: var(--color-text-placeholder);
    -webkit-text-fill-color: var(--color-text-placeholder);
  }
  .editor::selection {
    color: var(--color-text-strong);
    -webkit-text-fill-color: var(--color-text-strong);
    background: var(--blue-46-2);
  }
  @media (forced-colors: active) {
    .paint {
      display: none;
    }
    .editor {
      color: CanvasText;
      -webkit-text-fill-color: CanvasText;
      caret-color: CanvasText;
    }
  }
</style>
