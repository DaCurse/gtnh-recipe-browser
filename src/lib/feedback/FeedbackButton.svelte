<script lang="ts">
  import { feedbackAvailable } from '../deployment';

  let { openFeedback }: { openFeedback?: () => void } = $props();
  const available = feedbackAvailable();
</script>

{#if available}
  <button
    data-feedback-button
    aria-label="Feedback"
    aria-haspopup="dialog"
    disabled={!openFeedback}
    onclick={openFeedback}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 5h16v11H9l-5 4z M8 9h8m-8 3h6" />
    </svg>
    <span>Feedback</span>
  </button>
{/if}

<style>
  button {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    gap: 5px;
    min-height: 44px;
    padding: 0 4px;
    border: 0;
    background: transparent;
    color: var(--red-78-2);
    font:
      0.8rem Minecraft,
      sans-serif;
    cursor: pointer;
  }
  button:hover {
    color: var(--red-90);
  }
  svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6px;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  @media (max-width: 800px) {
    button {
      min-width: 44px;
    }
    span {
      display: none;
    }
  }
</style>
