<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { Snippet } from 'svelte';
  import { observeAnalyticsInteractions, trackEvent } from '../analytics';
  import {
    advance,
    INVITATION_DURATION,
    newEngagement,
    readEngagement,
    readyForInvitation,
    saveEngagement,
    settle,
    STORAGE_KEY,
  } from './engagement';
  import {
    createSubmission,
    MAX_FEEDBACK_LENGTH,
    sendSubmission,
    feedbackCategories,
    type FeedbackCategory,
    type FeedbackSource,
  } from './submission';

  let { children }: { children: Snippet<[() => void]> } = $props();
  const meaningfulEvents = new Set([
    'item_viewed',
    'catalog_search',
    'quest_search',
    'quest_viewed',
    'quest_chapter_viewed',
    'special_viewed',
    'finder_ingredient_added',
    'chain_route_viewed',
    'catalog_sort_changed',
    'catalog_layout_changed',
    'quest_located',
    'data_export_clicked',
  ]);
  const PAUSE_MS = 8_000;
  const IDLE_MS = 30_000;
  let engagement = newEngagement();
  let enabled = $state(true);
  let invitation = $state(false);
  let source: FeedbackSource = $state('manual');
  let dialog: HTMLDialogElement;
  let returnFocus: HTMLElement | null = null;
  const categoryIcons: Record<FeedbackCategory, string> = {
    General: 'M4 5h16v11H9l-5 4z M8 9h8m-8 3h6',
    Bug: 'M9 9V7a3 3 0 0 1 6 0v2M9 4 7 2m8 2 2-2M7 10 4 8m13 2 3-2M7 14H3m14 0h4M8 17l-4 3m12-3 4 3M12 9v11M7 9h10v6a5 5 0 0 1-10 0z',
    Idea: 'M9 18v-2a6 6 0 1 1 6 0v2m-6 0h6m-5 3h4M12 2V1M4 5 2 3m18 2 2-2',
    Help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2m0 3h.01',
  };
  let category = $state<FeedbackCategory>('General');
  let message = $state('');
  let status = $state<'idle' | 'sending' | 'error' | 'sent'>('idle');
  let submission: ReturnType<typeof createSubmission> | undefined;
  let lastInput = -Infinity;
  let lastInteraction = -Infinity;
  let invitationElement = $state<HTMLElement>();

  onMount(() => {
    engagement = readEngagement();
    enabled = engagement.enabled;
    const events = new AbortController();
    const options = { signal: events.signal, passive: true, capture: true };
    const noteInput = (event: Event) => {
      if (event.isTrusted) lastInput = performance.now();
    };
    for (const type of ['pointerdown', 'keydown', 'wheel', 'scroll', 'touchmove']) {
      window.addEventListener(type, noteInput, options);
    }
    window.addEventListener(
      'storage',
      (event) => {
        if (event.key !== STORAGE_KEY && event.key !== null) return;
        const next = readEngagement();
        if (engagement.invitationUntil !== next.invitationUntil || !next.enabled)
          invitation = false;
        engagement = next;
        enabled = next.enabled;
      },
      options,
    );
    const stopObserving = observeAnalyticsInteractions((name) => {
      if (
        !meaningfulEvents.has(name) ||
        !document.hasFocus() ||
        document.hidden ||
        lastInput === lastInteraction ||
        performance.now() - lastInput > IDLE_MS
      )
        return;
      advance(engagement, Date.now());
      if (!engagement.enabled || engagement.cooldownUntil || engagement.invitationUntil) return;
      lastInteraction = lastInput;
      engagement.interactions = Math.min(engagement.interactions + 1, 10);
      saveEngagement(engagement);
    });
    let previous = performance.now();
    let wasActive = false;
    const suspend = () => {
      wasActive = false;
      lastInput = -Infinity;
    };
    window.addEventListener('blur', suspend, options);
    document.addEventListener('visibilitychange', suspend, options);
    const timer = setInterval(() => {
      const now = Date.now();
      const time = performance.now();
      const gap = time - previous;
      previous = time;
      const before = engagement.invitationUntil || engagement.cooldownUntil;
      if (
        !invitationElement?.matches(':focus-within, :hover') &&
        !(dialog.open && source === 'automatic')
      ) {
        advance(engagement, now);
      }
      if (!engagement.invitationUntil) invitation = false;
      if (before !== (engagement.invitationUntil || engagement.cooldownUntil))
        saveEngagement(engagement);
      const quietFor = time - lastInput;
      const active = !document.hidden && document.hasFocus() && quietFor < IDLE_MS;
      const blocked = !engagement.enabled || engagement.cooldownUntil || engagement.invitationUntil;
      if (active && wasActive && !blocked && engagement.activeMs < engagement.threshold) {
        engagement.activeMs += Math.min(gap, 1_000);
        saveEngagement(engagement);
      }
      wasActive = active;
      if (
        active &&
        quietFor >= PAUSE_MS &&
        readyForInvitation(engagement) &&
        !document.querySelector(
          'dialog[open], [aria-modal=true], input:focus, textarea:focus, select:focus, [contenteditable=true]:focus',
        )
      ) {
        engagement.invitationUntil = now + INVITATION_DURATION;
        saveEngagement(engagement);
        invitation = true;
        trackEvent('feedback_prompt_shown', { source: 'automatic' });
      }
    }, 1_000);
    return () => {
      events.abort();
      stopObserving();
      clearInterval(timer);
    };
  });

  function openFeedback(origin: FeedbackSource) {
    if (dialog.open) return;
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    source = origin;
    invitation = false;
    if (status === 'sent') {
      status = 'idle';
      category = 'General';
      message = '';
      submission = undefined;
    }
    dialog.showModal();
    trackEvent('feedback_form_opened', { source });
  }

  function dismissInvitation() {
    settle(engagement, 'dismissed', Date.now());
    saveEngagement(engagement);
    invitation = false;
    trackEvent('feedback_dismissed', { source: 'automatic', surface: 'invitation' });
    void tick().then(focusFeedback);
  }

  function focusFeedback() {
    Array.from(document.querySelectorAll<HTMLButtonElement>('[data-feedback-button]:enabled'))
      .find((button) => button.getClientRects().length > 0)
      ?.focus({ preventScroll: true });
  }

  function closeFeedback() {
    if (status === 'sending') return;
    if (status !== 'sent') {
      if (source === 'automatic') {
        settle(engagement, 'dismissed', Date.now());
        saveEngagement(engagement);
      }
      trackEvent('feedback_dismissed', { source, surface: 'form' });
    }
    dialog.close();
    if (returnFocus?.isConnected) returnFocus.focus();
    else focusFeedback();
  }

  async function submit() {
    const value = message.trim();
    if (!value || value.length > MAX_FEEDBACK_LENGTH || status === 'sending') return;
    const selectedCategory = source === 'manual' ? category : undefined;
    if (
      submission?.properties.message !== value ||
      submission.properties.source !== source ||
      submission.properties.category !== selectedCategory
    ) {
      submission = createSubmission(value, source, selectedCategory);
    }
    status = 'sending';
    try {
      await sendSubmission(submission);
      settle(engagement, 'submitted', Date.now());
      saveEngagement(engagement);
      invitation = false;
      message = '';
      submission = undefined;
      status = 'sent';
      await tick();
      dialog.querySelector('button')?.focus();
    } catch {
      status = 'error';
    }
  }
</script>

{@render children(() => openFeedback('manual'))}

{#if invitation}
  <aside bind:this={invitationElement} class="invitation" aria-label="Feedback invitation">
    <span class="invite-title" role="status">Help improve the browser?</span>
    <button class="mc-button invite-action" onclick={() => openFeedback('automatic')}
      >Share feedback</button
    >
    <button class="close" aria-label="Dismiss feedback invitation" onclick={dismissInvitation}
      >×</button
    >
  </aside>
{/if}

<dialog
  bind:this={dialog}
  aria-labelledby="feedback-title"
  oncancel={(event) => {
    event.preventDefault();
    closeFeedback();
  }}
>
  <div class="title-row">
    <h2 id="feedback-title">Share feedback</h2>
    <button
      class="close"
      aria-label="Close feedback"
      disabled={status === 'sending'}
      onclick={closeFeedback}>×</button
    >
  </div>
  {#if status === 'sent'}
    <p role="status">Thanks! Your feedback was sent.</p>
    <button class="mc-button" onclick={closeFeedback}>Done</button>
  {:else}
    <form
      onsubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {#if source === 'manual'}
        <fieldset class="categories" disabled={status === 'sending'}>
          <legend>Feedback type</legend>
          {#each feedbackCategories as option (option)}
            <label data-category={option}>
              <input type="radio" name="feedback-category" value={option} bind:group={category} />
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d={categoryIcons[option]} />
              </svg>
              {option}
            </label>
          {/each}
        </fieldset>
      {/if}
      <label for="feedback-message">Message</label>
      <textarea
        id="feedback-message"
        bind:value={message}
        maxlength={MAX_FEEDBACK_LENGTH}
        required
        readonly={status === 'sending'}
        aria-describedby="feedback-privacy"
        rows="5"></textarea>
      <p id="feedback-privacy">Anonymous. Leave out personal information.</p>
      <label class="preference">
        <input
          type="checkbox"
          checked={enabled}
          onchange={(event) => {
            enabled = event.currentTarget.checked;
            engagement.enabled = enabled;
            if (!enabled) invitation = false;
            saveEngagement(engagement);
          }}
        />
        Show occasional feedback invitations
      </label>
      {#if status === 'error'}
        <p role="alert">Delivery unconfirmed. Your draft is still here.</p>
      {/if}
      <div class="actions">
        {#if status === 'sending'}<span role="status">Sending…</span>{/if}
        <button class="mc-button" disabled={!message.trim() || status === 'sending'} type="submit"
          >Send feedback</button
        >
      </div>
    </form>
  {/if}
</dialog>

<style>
  .invitation {
    position: fixed;
    z-index: 40;
    right: max(12px, env(safe-area-inset-right));
    bottom: max(12px, env(safe-area-inset-bottom));
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    width: min(17rem, calc(100% - 24px));
    box-sizing: border-box;
    padding: 4px 12px 12px;
    background: #1b1d20;
    border: 1px solid #44494e;
    border-radius: 6px;
    box-shadow: 0 8px 24px #0009;
    color: #e4e6e8;
  }
  .invite-title {
    font: 500 0.875rem/1.4 system-ui;
  }
  .invitation .close {
    grid-column: 2;
    grid-row: 1;
    margin-right: -8px;
    color: #a6abb0;
  }
  .invitation .close:is(:hover, :focus-visible) {
    color: #fff;
  }
  .invite-action {
    grid-column: 1 / -1;
    grid-row: 2;
    width: 100%;
  }
  dialog {
    width: min(32rem, calc(100% - 24px));
    max-height: calc(100dvh - 24px);
    padding: 16px;
    border: 1px solid #44494e;
    background: #1b1d20;
    color: #eee;
    border-radius: 8px;
    overflow: auto;
  }
  dialog::backdrop {
    background: #000a;
  }
  .title-row,
  .actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .actions {
    justify-content: flex-end;
  }
  h2 {
    margin: 0;
    font:
      1.15rem/1.4 Minecraft,
      sans-serif;
  }
  .close {
    min-width: 44px;
    min-height: 44px;
    border: 0;
    background: transparent;
    color: inherit;
    font-size: 1.4rem;
    cursor: pointer;
  }
  .categories {
    display: flex;
    gap: 8px;
    padding: 0;
    margin: 0;
    border: none;
  }
  .categories legend {
    margin-bottom: 4px;
  }
  .categories label {
    flex: 1;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 44px;
    border: 1px solid #44494e;
    border-radius: 5px;
    background: #23262a;
    color: #d7dade;
  }
  [data-category='General'] {
    --category-accent: #c7cdd4;
  }
  [data-category='Bug'] {
    --category-accent: #f6a19a;
  }
  [data-category='Idea'] {
    --category-accent: #e4ca79;
  }
  [data-category='Help'] {
    --category-accent: #96c2f4;
  }
  .categories label:hover {
    border-color: #737981;
  }
  .categories label:has(:checked) {
    color: var(--category-accent);
    border-color: var(--category-accent);
    background: color-mix(in srgb, var(--category-accent) 12%, #23262a);
  }
  .categories label:has(:focus-visible) {
    outline: 2px solid #e0e3e6;
    outline-offset: 2px;
  }
  .categories input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .categories svg {
    width: 16px;
    height: 16px;
    color: var(--category-accent);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  @media (max-width: 400px) {
    .categories label {
      flex-direction: column;
      gap: 2px;
      padding-block: 4px;
      font-size: 0.8rem;
    }
  }
  form {
    display: grid;
    gap: 10px;
  }
  textarea {
    width: 100%;
    padding: 8px;
    background: #17181b;
    color: inherit;
    border: 1px solid #44494e;
    font: inherit;
    font-size: max(16px, 1em);
    resize: vertical;
  }
  p {
    margin: 0 0 8px;
  }
  #feedback-privacy {
    color: #a6abb0;
    font-size: 0.875rem;
  }
  .preference {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
  }
  .preference input {
    accent-color: #d6bd73;
  }
</style>
