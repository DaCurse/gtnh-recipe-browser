<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import CloseIcon from './CloseIcon.svelte';
  import MinecraftText from './MinecraftText.svelte';
  let {
    title,
    label = title,
    close,
    children,
    icon,
    width = 560,
    fill = false,
    padded = true,
    name,
    opener,
  }: {
    title: string;
    /** Accessible name when the title alone doesn't describe the window. */
    label?: string;
    close: () => void;
    children: Snippet;
    icon?: Snippet;
    width?: number;
    /** Keep the full height, for windows whose content loads or filters in place. */
    fill?: boolean;
    padded?: boolean;
    /** Class name on the dialog, for styles and tests that target one window. */
    name?: string;
    /** Focus returns here on closing. Defaults to whatever was focused before. */
    opener?: HTMLElement;
  } = $props();
  let dialog: HTMLDialogElement;
  let pressedBackdrop = false;
  let mounted = false;

  onMount(() => {
    const returnTo =
      opener ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : undefined);
    const element = dialog;
    element.showModal();
    mounted = true;
    // Opening with a tap shouldn't light up the close button.
    (element.querySelector<HTMLElement>('[data-autofocus]') ?? element).focus();
    return () => {
      mounted = false;
      if (element.open) element.close();
      if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    };
  });
</script>

<dialog
  bind:this={dialog}
  class={['window', name]}
  class:fill
  style:--window-width={`${width}px`}
  aria-label={label}
  tabindex="-1"
  oncancel={(event) => {
    // A file picker or nested window inside this one also reports cancel.
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    close();
  }}
  onclose={(event) => {
    // Browsers may close a window on a second Escape without asking.
    if (event.target === event.currentTarget && mounted) close();
  }}
  onkeydown={(event) => {
    // Escape closes this window only, not whatever the page does with Escape.
    if (event.key === 'Escape') event.stopPropagation();
  }}
  onpointerdown={(event) => (pressedBackdrop = event.target === dialog)}
  onclick={(event) => {
    if (pressedBackdrop && event.target === dialog) close();
  }}
>
  <div class="frame">
    <header>
      {@render icon?.()}
      <h2><MinecraftText text={title} inline /></h2>
      <button class="mc-button icon-button" aria-label="Close" onclick={close}><CloseIcon /></button
      >
    </header>
    <div class="body" class:padded>{@render children()}</div>
  </div>
</dialog>

<style>
  .window {
    width: min(var(--window-width), calc(100% - 24px));
    max-width: none;
    max-height: min(86dvh, 820px);
    padding: 0;
    overflow: hidden;
    border: 2px solid var(--color-outline);
    border-radius: 0;
    outline: 0;
    background: var(--color-surface);
    color: var(--color-text);
    box-shadow: 0 12px 40px var(--black-a60);
    text-align: left;
    font: 400 var(--text-base) / 1.45 var(--font-sans);
  }
  .window[open] {
    display: flex;
  }
  .window.fill {
    height: min(86dvh, 760px);
  }
  .window::backdrop {
    background: var(--color-backdrop);
  }
  .frame {
    display: flex;
    flex-direction: column;
    width: 100%;
    min-width: 0;
    min-height: 0;
    border: 2px solid;
    border-color: var(--color-bevel-light) var(--color-bevel-dark) var(--color-bevel-dark)
      var(--color-bevel-light);
  }
  header {
    display: flex;
    flex: none;
    align-items: center;
    gap: 10px;
    padding: 8px 8px 8px 16px;
    border-bottom: 2px solid var(--color-outline);
  }
  h2 {
    flex: 1;
    min-width: 0;
    margin: 0;
    color: var(--color-text);
    font: 400 18px/24px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
    overflow-wrap: anywhere;
  }
  .body {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    scrollbar-color: var(--color-border-strong) transparent;
  }
  .padded {
    padding: 14px 16px 16px;
  }
</style>
