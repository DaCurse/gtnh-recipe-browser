<script lang="ts">
  import { drawVisiblePart } from './portrait';
  import type { TaskMob } from './text';
  import type { FindMob } from './types';

  // PanelTaskHunt and PanelTaskMeeting: a line of text, and below it the mob in
  // the middle of an area 64 GUI pixels high (PanelEntityPreview).
  let { mob, findMob }: { mob: TaskMob; findMob?: FindMob } = $props();

  const search = $derived(findMob?.(mob.name));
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
      {#if found}
        <div class="mob-area" role="img" aria-label={found.title}>
          <canvas
            class:half={mob.name === 'TwilightForest.Naga'}
            use:drawVisiblePart={found.portrait}
          ></canvas>
        </div>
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
  /* A mob fills half of the area's height, or half of its width if it is wide. */
  canvas {
    width: 50%;
    height: 50%;
    object-fit: contain;
  }
  /* PanelEntityPreview draws the Naga at half the size. */
  canvas.half {
    width: 25%;
    height: 25%;
  }
</style>
