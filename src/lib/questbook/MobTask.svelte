<script lang="ts">
  import { untrack } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { devicePixelRatio } from 'svelte/reactivity/window';
  import { useMob } from './mobRenderer';
  import type { FoundMob } from './mobs';
  import { STILL_YAW, yawAt } from './mobView';
  import { drawVisiblePart } from './portrait';
  import type { TaskMob } from './text';
  import type { FindMob } from './types';

  // PanelTaskHunt and PanelTaskMeeting: a line of text, and below it the mob in
  // the middle of an area 64 GUI pixels high (PanelEntityPreview).
  let { mob, findMob }: { mob: TaskMob; findMob?: FindMob } = $props();

  const search = $derived(findMob?.(mob));
  /** The browser can't draw models, so the portrait has to do. */
  let undrawable = $state(false);

  /** Turns the mob for as long as it is on the screen. */
  function turning({ body, model }: NonNullable<FoundMob['figure']>) {
    return (canvas: HTMLCanvasElement) => {
      const figure = useMob(model);
      let frame = 0;
      let onScreen = true;
      const draw = (time: number) => {
        cancelAnimationFrame(frame);
        frame = 0;
        const still = prefersReducedMotion.current;
        try {
          figure.draw(canvas, body, still ? STILL_YAW : yawAt(time));
        } catch {
          undrawable = true;
          return;
        }
        if (onScreen && !still) frame = requestAnimationFrame(draw);
      };
      const fit = () => {
        const scale = Math.min(devicePixelRatio.current ?? 1, 3);
        canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
        canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
        draw(performance.now());
      };
      const resize = new ResizeObserver(fit);
      const visible = new IntersectionObserver(([entry]) => {
        onScreen = entry!.isIntersecting;
        if (onScreen) draw(performance.now());
      });
      $effect(() => {
        void [devicePixelRatio.current, prefersReducedMotion.current];
        untrack(fit);
      });
      resize.observe(canvas);
      visible.observe(canvas);
      return () => {
        resize.disconnect();
        visible.disconnect();
        cancelAnimationFrame(frame);
        figure.stop();
      };
    };
  }
</script>

{#snippet text(name: string)}
  <p>{mob.meet ? `Meet ${name} x${mob.amount}` : `Kill ${name} 0/${mob.amount}`}</p>
{/snippet}

<div class="mob-task">
  {#if search}
    {#await search}
      {@render text(mob.name)}
      <div class="mob-area loading"></div>
    {:then found}
      {@render text(found?.title ?? mob.name)}
      {#if found?.figure && !undrawable}
        <div class="mob-area" role="img" aria-label={found.title}>
          <canvas class="figure" {@attach turning(found.figure)}></canvas>
        </div>
      {:else if found && !found.textOnly}
        {#await found.portrait() then portrait}
          {#if portrait}
            <div class="mob-area" role="img" aria-label={found.title}>
              <canvas
                class="portrait"
                class:half={mob.name === 'TwilightForest.Naga'}
                use:drawVisiblePart={portrait}
              ></canvas>
            </div>
          {/if}
        {:catch}
          <!-- The text says it all. -->
        {/await}
      {/if}
    {:catch}
      {@render text(mob.name)}
    {/await}
  {:else}
    {@render text(mob.name)}
  {/if}
</div>

<style>
  p {
    margin: 0;
    color: var(--neutral-74);
    font: var(--text-base) Minecraft;
    line-height: 24px;
    text-align: center;
    overflow-wrap: anywhere;
  }
  .mob-area {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 128px;
    margin-top: 8px;
  }
  .figure {
    width: 100%;
    height: 100%;
  }
  /* A mob fills half of the area's height, or half of its width if it is wide. */
  .portrait {
    width: 50%;
    height: 50%;
    object-fit: contain;
  }
  /* PanelEntityPreview draws the Naga at half the size. */
  .portrait.half {
    width: 25%;
    height: 25%;
  }
</style>
