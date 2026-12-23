<script lang="ts">
  import { ItemTouch, openItemActions } from '../items/itemTouch.svelte';
  import ItemIcon from '../items/ItemIcon.svelte';
  import FloatingCatalogTooltip from '../tooltips/FloatingCatalogTooltip.svelte';
  import { oreCycle } from '../items/oreCycle';
  import {
    oreArrowRects,
    oreLineRect,
    oreSceneBounds,
    oreSlotSize,
    type OreScene,
    type OreComponent,
  } from './oreDiagram';
  import { machineUiAsset, RECIPE_UI_SCALE } from '../recipes/machineUi';
  import type { CatalogEntry, RecipeView } from '../types';
  import type { SpecialResolver } from './specialData';
  let {
    scene,
    label = 'Ore processing diagram',
    resolve,
    navigate,
  }: {
    scene: OreScene;
    label?: string;
    resolve: SpecialResolver;
    navigate: (id: string, view: RecipeView) => void;
  } = $props();
  const scale = RECIPE_UI_SCALE;
  const touch = new ItemTouch();
  const bounds = $derived(oreSceneBounds(scene));
  let tooltip = $state<{ entry: CatalogEntry; notes: string[]; machine: boolean }>();
  let x = $state(0),
    y = $state(0);
  function show(
    event: PointerEvent | FocusEvent,
    entry: CatalogEntry,
    notes: string[],
    machine = false,
  ) {
    if (event instanceof PointerEvent) {
      if (event.pointerType === 'touch') return;
      x = event.clientX;
      y = event.clientY;
    } else {
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
      x = rect.right;
      y = rect.bottom;
    }
    tooltip = { entry, notes, machine };
  }
  function move(event: PointerEvent) {
    if (tooltip) {
      x = event.clientX;
      y = event.clientY;
    }
  }
  function amount(component: OreComponent, fluid: boolean) {
    if (component.amount === undefined || (component.amount === 1 && !fluid)) return '';
    return fluid ? `${component.amount}L` : component.amount.toLocaleString('en-US');
  }
</script>

<section class="native-ore-diagram" aria-label={label}>
  <div class="diagram-scroll">
    <div
      class="diagram-canvas"
      style:width={`${bounds.width * scale}px`}
      style:height={`${bounds.height * scale}px`}
    >
      <svg
        class="diagram-background"
        viewBox={`0 0 ${bounds.width} ${bounds.height}`}
        aria-hidden="true"
      >
        {#each scene.paths as path, index (index)}
          <rect class="diagram-segment" {...oreLineRect(path.a, path.b)} />
          {#if path.arrow}
            {#each oreArrowRects(path.a, path.b) as rect, index (index)}<rect
                class="diagram-arrowhead"
                {...rect}
              />{/each}
          {/if}
        {/each}
        {#each scene.slots as slot, index (index)}
          {@const size = oreSlotSize(slot)}
          <image
            href={machineUiAsset(size === 26 ? 'ore-slot-big.png' : 'ore-slot.png')}
            x={slot.pos[0] - size / 2}
            y={slot.pos[1] - size / 2}
            width={size}
            height={size}
          >
            <title>{slot.notes.join(' · ')}</title>
          </image>
        {/each}
      </svg>
      {#each scene.text ?? [] as text, index (index)}
        <span
          class="diagram-text"
          class:shadow={text.shadow}
          class:panel-ink={text.colour === 0}
          style:left={`${text.pos[0] * scale}px`}
          style:top={`${text.pos[1] * scale}px`}
          style:color={text.colour === 0
            ? undefined
            : `#${text.colour.toString(16).padStart(6, '0')}`}
          style:font-size={`${(text.small ? 5 : 9) * scale}px`}>{text.text}</span
        >
      {/each}
      {#each scene.groups as group, index (index)}
        {@const frozen = touch.frozen(`group:${index}`)}
        {@const component =
          (frozen ? group.components.find((component) => component.id === frozen.id) : undefined) ??
          group.components[$oreCycle % group.components.length]!}
        {@const entry = frozen ?? resolve(component.id)}
        {#if entry}
          <button
            class="diagram-item"
            data-goods-id={component.id}
            aria-label={entry.name}
            use:touch.action={{
              key: `group:${index}`,
              entry,
              activate: (item) => navigate(item.id, 'recipes'),
              navigate,
              notes: [...group.notes, ...component.notes],
              clearHover: () => (tooltip = undefined),
            }}
            style:left={`${(group.pos[0] - 9) * scale}px`}
            style:top={`${(group.pos[1] - 9) * scale}px`}
            style:width={`${18 * scale}px`}
            style:height={`${18 * scale}px`}
            onpointerenter={(event) => show(event, entry, [...group.notes, ...component.notes])}
            onpointermove={move}
            onpointerleave={() => (tooltip = undefined)}
            onfocus={(event) => show(event, entry, [...group.notes, ...component.notes])}
            onblur={() => (tooltip = undefined)}
            onclick={() => navigate(component.id, 'recipes')}
            oncontextmenu={(event) => {
              event.preventDefault();
              navigate(component.id, 'usages');
            }}
          >
            <ItemIcon {entry} size={18 * scale} frame={false} />
            {#if amount(component, entry.kind === 'fluid')}
              <span
                class="diagram-amount"
                class:fluid={entry.kind === 'fluid'}
                style:font-size={`${Math.max(9, (component.amount! >= 100 ? 3.375 : 6.75) * scale)}px`}
                >{amount(component, entry.kind === 'fluid')}</span
              >
            {/if}
            {#if component.info}<span
                class="diagram-info"
                style:font-size={`${Math.max(9, 3.375 * scale)}px`}>{component.info}</span
              >{/if}
          </button>
        {/if}
      {/each}
      {#each scene.labels as label, index (index)}
        {@const entry = resolve(label.id)}
        {#if entry}
          <button
            class="diagram-item diagram-machine"
            aria-label={label.notes.join(' · ') || entry.name}
            use:touch.action={{
              key: `machine:${index}`,
              entry,
              activate: (item) => navigate(item.id, 'machineUsages'),
              hold: (item) =>
                openItemActions(
                  item,
                  (id, view) => navigate(id, view === 'usages' ? 'machineUsages' : view),
                  'Machine Usages',
                ),
              notes: label.notes,
              clearHover: () => (tooltip = undefined),
            }}
            style:left={`${(label.pos[0] - 9) * scale}px`}
            style:top={`${(label.pos[1] - 9) * scale}px`}
            style:width={`${18 * scale}px`}
            style:height={`${18 * scale}px`}
            onpointerenter={(event) => show(event, entry, label.notes, true)}
            onpointermove={move}
            onpointerleave={() => (tooltip = undefined)}
            onfocus={(event) => show(event, entry, label.notes, true)}
            onblur={() => (tooltip = undefined)}
            onclick={() => navigate(label.id, 'machineUsages')}
            oncontextmenu={(event) => {
              event.preventDefault();
              navigate(label.id, 'recipes');
            }}
          >
            <ItemIcon {entry} size={18 * scale} frame={false} />
          </button>
        {/if}
      {/each}
    </div>
  </div>
</section>
{#if tooltip}
  <FloatingCatalogTooltip
    entry={tooltip.entry}
    {x}
    {y}
    notes={tooltip.notes}
    action={tooltip.machine
      ? 'Click: Machine usages · Right-click: Recipes'
      : 'Left-click: Recipes · Right-click: Usages'}
  />
{/if}

<style>
  .diagram-text {
    position: absolute;
    font-family: Minecraft, monospace;
    line-height: 1;
    /* NEICustomDiagram's Text.position is the middle of the text. */
    transform: translate(-50%, -50%);
    white-space: nowrap;
  }
  .diagram-text.shadow {
    text-shadow: 1px 1px var(--neutral-19);
  }
  /* NEI's dark theme draws the light GUI's black ink in the panel's own color. */
  .diagram-text.panel-ink {
    color: var(--recipe-text);
    text-shadow: var(--recipe-shadow);
  }
  .diagram-scroll {
    max-width: 100%;
    overflow-x: auto;
    scrollbar-width: thin;
  }
  .diagram-canvas {
    position: relative;
    margin: auto;
  }
  .diagram-background {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    image-rendering: pixelated;
    pointer-events: none;
  }
  .diagram-background rect {
    fill: var(--neutral-80);
    shape-rendering: crispEdges;
  }
  .diagram-item {
    position: absolute;
    isolation: isolate;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
  }
  .diagram-item:hover,
  .diagram-item:focus-visible {
    background: var(--white-a08);
  }
  .diagram-item:focus-visible {
    outline: 1px solid var(--neutral-80);
  }
  .diagram-amount,
  .diagram-info {
    position: absolute;
    z-index: 1;
    pointer-events: none;
    font-family: Minecraft, monospace;
    line-height: 1;
    color: white;
    text-shadow: 1px 1px var(--neutral-25);
    white-space: nowrap;
  }
  .diagram-amount {
    right: 1px;
    bottom: 1px;
  }
  .diagram-amount.fluid {
    right: auto;
    left: 1px;
  }
  .diagram-info {
    top: 1px;
    left: 1px;
    color: var(--mc-e);
  }
</style>
