<script lang="ts">
  let {
    label,
    value,
    thin = false,
    color,
  }: {
    label: string;
    /** Percent done. Leave out when the amount of work isn't known. */
    value?: number;
    thin?: boolean;
    /** A color token, when the bar has a meaning of its own. */
    color?: string;
  } = $props();
</script>

<div
  class="load-progress"
  class:indeterminate={value === undefined}
  class:thin
  role="progressbar"
  aria-label={label}
  aria-valuemin="0"
  aria-valuemax="100"
  aria-valuenow={value === undefined ? undefined : Math.round(value)}
>
  <span style:width={value === undefined ? undefined : `${value}%`} style:background={color}></span>
</div>

<style>
  .load-progress {
    width: 100%;
    height: 12px;
    overflow: hidden;
    border: 2px solid var(--color-bevel-light);
    background: var(--color-field);
  }
  .thin {
    height: 6px;
    border-width: 1px;
  }
  span {
    display: block;
    height: 100%;
    background: var(--color-progress);
    transition: width 0.16s ease-out;
  }
  .indeterminate span {
    width: 35%;
    animation: load-slide 1.2s ease-in-out infinite;
  }
  @keyframes load-slide {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(290%);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .indeterminate span {
      width: 100%;
      opacity: 0.5;
      animation: none;
    }
  }
</style>
