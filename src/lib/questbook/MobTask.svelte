<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion';
  import { mobCanvas } from '../mobs/mobCanvas.svelte';
  import { QUEST_HEIGHT, questView, STILL_YAW, yawAt } from '../mobs/mobView';
  import NoModel from '../mobs/NoModel.svelte';
  import type { FoundMob } from './mobs';
  import { drawVisiblePart } from './portrait';
  import type { TaskMob } from './text';
  import type { FindMob } from './types';

  // PanelTaskHunt and PanelTaskMeeting: a line of text, and below it the mob in
  // the middle of an area 64 GUI pixels high (PanelEntityPreview).
  let { mob, findMob }: { mob: TaskMob; findMob?: FindMob } = $props();

  const search = $derived(findMob?.(mob));
  /** The browser can't draw models, so the portrait has to do. */
  let undrawable = $state(false);

  const turning = ({ body, model }: NonNullable<FoundMob['figure']>) =>
    mobCanvas(
      model,
      (time, { clientWidth, clientHeight }) =>
        questView(
          body,
          Math.round((clientWidth / clientHeight) * QUEST_HEIGHT),
          prefersReducedMotion.current ? STILL_YAW : yawAt(time),
        ),
      () => !prefersReducedMotion.current,
      () => (undrawable = true),
    );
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
          {:else if found.figure}
            <div class="mob-area"><NoModel /></div>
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
