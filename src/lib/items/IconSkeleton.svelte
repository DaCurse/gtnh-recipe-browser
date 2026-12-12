<script lang="ts">
  let { size = 48 }: { size?: number } = $props();
</script>

<span class="icon-skeleton" style:width={`${size}px`} style:height={`${size}px`} aria-hidden="true">
  <span
    style:width={`${Math.round(size * 0.6875)}px`}
    style:height={`${Math.round(size * 0.6875)}px`}
  ></span>
</span>

<style>
  .icon-skeleton {
    flex-shrink: 0;
    display: grid;
    place-items: center;
  }
  .icon-skeleton > span {
    border: 2px solid var(--neutral-74-a19);
    border-radius: var(--radius-sm);
    background: linear-gradient(
      90deg,
      var(--neutral-74-a07) 25%,
      var(--slate-89-a18) 50%,
      var(--neutral-74-a07) 75%
    );
    background-size: 200% 100%;
    animation: shimmer 1.6s ease-in-out infinite;
  }
  @keyframes shimmer {
    to {
      background-position: -200% 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .icon-skeleton > span {
      animation: none;
    }
  }
</style>
