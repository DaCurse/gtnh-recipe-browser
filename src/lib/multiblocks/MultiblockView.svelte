<script lang="ts">
  import { untrack } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { devicePixelRatio } from 'svelte/reactivity/window';
  import { trackEvent } from '../analytics';
  import { errorReport, loadFailure } from '../dataset/loadDiagnostics';
  import SpecialGoods from '../special/SpecialGoods.svelte';
  import type { SpecialGoods as Goods, SpecialResolver } from '../special/specialData';
  import FloatingCatalogTooltip from '../tooltips/FloatingCatalogTooltip.svelte';
  import FloatingTooltip from '../tooltips/FloatingTooltip.svelte';
  import type { RecipeView } from '../types';
  import EmptyState from '../ui/EmptyState.svelte';
  import LoadingProgress from '../ui/LoadingProgress.svelte';
  import Slider from '../ui/Slider.svelte';
  import { OrbitCamera } from './camera';
  import type { MultiblockKind } from './format';
  import { viewGestures } from './pointerGestures';
  import { StructureRenderer, type TextureLayers } from './renderer';
  import type { MultiblockPayload, MultiblockRepository } from './repository';
  import type { Structure } from './structure';

  let {
    payload,
    repository,
    filter,
    resolve,
    navigate,
  }: {
    payload: MultiblockPayload;
    repository: MultiblockRepository;
    /** Blocks that don't match are faded, as with the game's recipe search. */
    filter: string;
    resolve: SpecialResolver;
    navigate: (id: string, view: RecipeView) => void;
  } = $props();

  const SLOT = 48;
  const KEY_TURN = 10;

  let loaded = $state.raw<{ structure: Structure; pictures: TextureLayers }>();
  let error = $state('');
  /** Why the browser can't draw the multiblock. */
  let undrawable = $state('');
  let attempt = $state(0);
  let settings = $state.raw<number[]>([]);
  /** 0 shows all layers. */
  let layer = $state(0);
  let showHatches = $state(false);
  let selected = $state<number>();
  /** Focused by a click or tap, which needs no outline. The first key shows it. */
  let pointed = $state(false);
  let hovered = $state.raw<{ index: number; x: number; y: number }>();
  let sceneHeight = $state(0);
  let renderer = $state.raw<StructureRenderer>();
  /** Counts lost graphics contexts, each of which needs a new canvas. */
  let restarts = $state(0);
  const camera = new OrbitCamera();
  let aspect = 1;
  /** The camera has its first position, which needs the size of the picture. */
  let fitted = false;
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onScreen = true;

  type Part = 'camera' | 'block' | 'candidates' | 'components' | 'hatches' | 'layer' | 'setting';
  let usedParts: Part[] = [];
  /** Reports once per multiblock that a part of the view was used. */
  function used(part: Part) {
    if (usedParts.includes(part)) return;
    usedParts.push(part);
    const name = structure && resolve(structure.data.controller)?.name;
    trackEvent('multiblock_used', { part, ...(name && { multiblock_name: name }) });
  }
  function failed(reason: 'load' | 'draw', cause: unknown) {
    trackEvent('multiblock_failed', {
      reason,
      ...(reason === 'load' ? loadFailure(cause) : errorReport(cause)),
    });
  }

  /** An item opens the multiblock with the tier or channels it is for. */
  function openingSettings(structure: Structure): number[] {
    const values = structure.defaults();
    const { tier, channels } = payload;
    if (!tier) return values;
    return structure.data.controls.map(({ key, min, max }, index) => {
      const meant = channels.length ? channels.includes(key) : key === 'tier';
      return meant ? Math.max(min, Math.min(max, tier)) : values[index]!;
    });
  }

  $effect(() => {
    void attempt;
    const { multiblock } = payload;
    let cancelled = false;
    error = '';
    undrawable = '';
    usedParts = [];
    void (async () => {
      const structure = await repository.structure(multiblock);
      const pictures = await repository.textures(structure);
      if (cancelled) return;
      settings = openingSettings(structure);
      fitted = false;
      loaded = { structure, pictures };
    })().catch((reason: unknown) => {
      if (cancelled) return;
      error = reason instanceof Error ? reason.message : String(reason);
      failed('load', reason);
    });
    return () => {
      cancelled = true;
      loaded = undefined;
    };
  });

  const structure = $derived(loaded?.structure);
  const cells = $derived(structure?.cells(settings));
  const accepts = $derived(structure?.accepts(settings));
  const bounds = $derived(cells && structure!.bounds(cells));
  const layers = $derived(bounds ? bounds.max[1] - bounds.min[1] + 1 : 0);
  const level = $derived(bounds && layer ? bounds.min[1] + Math.min(layer, layers) - 1 : undefined);
  const components = $derived(cells ? structure!.components(cells, level) : []);
  const componentGoods = $derived(
    components.map(({ goods, amount }): Goods => ({ goodsId: goods, amount })),
  );
  const hasHatches = $derived(structure?.hasHatches ?? false);
  /** The blocks that the filter fades. None if nothing here matches it. */
  const faded = $derived.by((): ((kind: MultiblockKind) => boolean) | undefined => {
    const words = filter.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length || !structure) return undefined;
    const matches = new Set(
      structure.data.kinds
        .map((number) => structure.library.kinds[number]!)
        .filter(({ picked, name }) => {
          const names = `${name} ${(picked && resolve(picked)?.name) ?? ''}`.toLocaleLowerCase();
          return words.every((word) => names.includes(word));
        }),
    );
    return matches.size ? (kind) => !matches.has(kind) : undefined;
  });
  const candidates = $derived.by((): Goods[] => {
    const element =
      selected === undefined ? undefined : structure?.element(accepts?.[selected] ?? 0);
    return (element?.slots ?? []).flatMap((slot) => {
      // Items that NEI hides are not in the dataset.
      const alternatives = slot.filter((goods) => resolve(goods));
      const [goodsId] = alternatives;
      return goodsId ? [{ goodsId, ...(alternatives.length > 1 ? { alternatives } : {}) }] : [];
    });
  });
  /** From the right edge to the left, as many below each other as fit. */
  const candidatePositions = $derived.by(() => {
    const rows = Math.max(1, Math.floor((sceneHeight - 16) / SLOT));
    const columns = Math.ceil(candidates.length / rows);
    return candidates.map((_, index) => ({
      pos: [(columns - 1 - Math.floor(index / rows)) * 18, (index % rows) * 18] as [number, number],
    }));
  });
  const tooltip = $derived.by(() => {
    const entry = hovered ? (cells?.[hovered.index] ?? 0) : 0;
    if (!entry) return undefined;
    const { name, picked } = structure!.kind(entry);
    const dot = structure!.element(accepts?.[hovered!.index] ?? 0)?.dot;
    const hint = dot ? structure!.hint(dot) : undefined;
    return {
      name,
      entry: picked ? resolve(picked) : undefined,
      notes: dot ? [`Hint dot: ${dot}`, ...(hint ? [`Valid hatches: ${hint}`] : [])] : [],
    };
  });

  function invalidate() {
    if (frame || !renderer) return;
    frame = requestAnimationFrame(draw);
  }

  function draw(time: number) {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    frame = 0;
    if (!renderer || !structure || !onScreen) return;
    const marks = [];
    const own = structure.sprites.length;
    if (hovered)
      marks.push({ index: hovered.index, mark: own + (hovered.index === selected ? 2 : 0) });
    if (selected !== undefined && selected !== hovered?.index)
      marks.push({ index: selected, mark: own + 1 });
    const { size } = structure;
    const next = renderer.draw({
      camera,
      center: size.map((length) => length / 2),
      // Some blocks reach into the next.
      radius: Math.hypot(...size) / 2 + 2,
      time,
      hatches: showHatches,
      marks: marks.map(({ index, mark }) => ({ position: structure.position(index), layer: mark })),
    });
    if (Number.isFinite(next)) timer = setTimeout(invalidate, next);
  }

  /** Gives the picture as many pixels as it takes on the screen, and draws it at once. */
  function fit(canvas: HTMLCanvasElement) {
    // In a tab that is not shown.
    if (!canvas.clientWidth) return;
    const scale = Math.min(devicePixelRatio.current ?? 1, 2);
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
    aspect = canvas.width / canvas.height;
    if (!fitted && bounds) camera.reset(bounds, aspect);
    fitted = true;
    draw(performance.now());
  }

  /** Shows a texture that moves. The pictures for that load when they are first needed. */
  let moves = $state(false);
  $effect(() => {
    if (!moves || !renderer || !loaded || prefersReducedMotion.current) return;
    const target = renderer;
    let cancelled = false;
    repository.frames(loaded.structure, loaded.pictures).then(
      (frames) => {
        if (cancelled) return;
        target.setFrames(frames);
        invalidate();
      },
      () => {
        /* The first pictures stay. */
      },
    );
    return () => {
      cancelled = true;
      target.setFrames([]);
    };
  });
  $effect(() => {
    if (!renderer || !structure || !cells || !accepts) return;
    const faces = structure.faces(cells, level, faded);
    moves = faces.moving.size > 0;
    renderer.setFaces(faces);
    renderer.setHatches(structure.hatchFaces(accepts, level));
    untrack(invalidate);
  });
  $effect(() => {
    void [showHatches, selected, hovered, renderer];
    untrack(invalidate);
  });

  function pick(at: Event, x: number, y: number): number | undefined {
    const box = (at.currentTarget as HTMLElement | null)?.getBoundingClientRect();
    if (!cells || !box) return undefined;
    const ray = camera.ray(x - box.left, y - box.top, box.width, box.height);
    return structure!.pick(cells, camera.eye, ray, level);
  }

  function point(event: PointerEvent) {
    const index = pick(event, event.clientX, event.clientY);
    hovered = index === undefined ? undefined : { index, x: event.clientX, y: event.clientY };
  }

  function choose(index: number | undefined) {
    selected = index === selected ? undefined : index;
    if (selected !== undefined) used('block');
  }

  /** Without a pointer, the block in the middle of the view is meant. */
  function chooseMiddle(event: KeyboardEvent) {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    const index = pick(event, x, y);
    choose(index);
    hovered = index === undefined || selected === undefined ? undefined : { index, x, y };
  }

  function resetView() {
    if (bounds) camera.reset(bounds, aspect);
    invalidate();
  }

  function change(control: number, value: number) {
    settings = settings.with(control, value);
    used('setting');
    selected = undefined;
    hovered = undefined;
  }

  function press(event: KeyboardEvent) {
    // The browser's own shortcuts, such as its zoom.
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      pointed = false;
      chooseMiddle(event);
      return;
    }
    const turns: Record<string, [number, number]> = {
      ArrowLeft: [-KEY_TURN, 0],
      ArrowRight: [KEY_TURN, 0],
      ArrowUp: [0, KEY_TURN],
      ArrowDown: [0, -KEY_TURN],
    };
    const turn = turns[event.key];
    if (turn) camera.rotate(...turn);
    else if (event.key === '+' || event.key === '=') camera.zoom(0.8);
    else if (event.key === '-') camera.zoom(1.25);
    else return;
    event.preventDefault();
    pointed = false;
    hovered = undefined;
    invalidate();
    used('camera');
  }

  /** Runs the 3D view on its canvas for as long as the page shows it. */
  function view(source: { structure: Structure; pictures: TextureLayers }) {
    return (canvas: HTMLCanvasElement) => {
      let created: StructureRenderer;
      try {
        created = new StructureRenderer(canvas, source.structure.library.shapes, source.pictures);
      } catch (reason) {
        undrawable = reason instanceof Error ? reason.message : String(reason);
        failed('draw', reason);
        return;
      }
      const resize = new ResizeObserver(() => fit(canvas));
      $effect(() => {
        // The same size can take more pixels, as on another screen.
        void devicePixelRatio.current;
        untrack(() => fit(canvas));
      });
      const visible = new IntersectionObserver(([entry]) => {
        onScreen = entry!.isIntersecting;
        if (onScreen) invalidate();
      });
      const lost = (event: Event) => {
        event.preventDefault();
        restarts++;
      };
      const stop = viewGestures(canvas, {
        rotate: (x, y) => {
          hovered = undefined;
          // As fast as in the game, whose pixels are larger.
          camera.rotate(x * 0.4, y * 0.4);
          invalidate();
          used('camera');
        },
        pan: (x, y) => {
          hovered = undefined;
          camera.pan(x, y, canvas.clientHeight);
          invalidate();
          used('camera');
        },
        zoom: (factor) => {
          hovered = undefined;
          camera.zoom(factor);
          invalidate();
          used('camera');
        },
        hover: point,
        leave: () => (hovered = undefined),
        reset: resetView,
        press: (event) => {
          choose(pick(event, event.clientX, event.clientY));
          if (event.pointerType === 'touch' && selected !== undefined) point(event);
        },
      });
      resize.observe(canvas);
      visible.observe(canvas);
      canvas.addEventListener('webglcontextlost', lost);
      renderer = created;
      return () => {
        canvas.removeEventListener('webglcontextlost', lost);
        resize.disconnect();
        visible.disconnect();
        stop();
        cancelAnimationFrame(frame);
        clearTimeout(timer);
        frame = 0;
        renderer = undefined;
        created.destroy();
      };
    };
  }

  const capitalize = (text: string) => text[0]!.toUpperCase() + text.slice(1);
</script>

<svelte:window onpointerdown={() => (hovered = undefined)} />

{#if error}
  <EmptyState
    error
    title="The multiblock didn’t load"
    text={navigator.onLine
      ? 'Check your connection and try again.'
      : 'You’re offline, and this version isn’t downloaded. Connect to the internet and try again.'}
    details={error}
    retry={() => attempt++}
  />
{:else}
  <div class="multiblock" data-controller={loaded?.structure.data.controller}>
    <div class="components" aria-label="Blocks needed">
      <SpecialGoods
        goods={componentGoods}
        pageSize={999}
        joined
        detailNotes={false}
        {resolve}
        navigate={(id, view) => {
          used('components');
          navigate(id, view);
        }}
      />
    </div>
    <div class="scene" bind:clientHeight={sceneHeight}>
      {#if undrawable}
        <EmptyState
          error
          title={restarts ? 'The 3D view stopped' : 'This browser can’t show the 3D view'}
          text={restarts
            ? 'The browser ended it. Try again.'
            : 'Turn on graphics acceleration in its settings, or try another browser.'}
          details={undrawable}
          retry={restarts
            ? () => {
                undrawable = '';
                restarts++;
              }
            : undefined}
        />
      {:else if loaded}
        {#key restarts}
          <!-- The role lets the arrow keys through a screen reader. -->
          <!-- svelte-ignore a11y_no_interactive_element_to_noninteractive_role -->
          <canvas
            tabindex="0"
            role="application"
            aria-label="3D view. Arrow keys turn it, plus and minus zoom, and Enter picks the block in the middle."
            class:pointed
            onpointerdown={() => (pointed = true)}
            onblur={() => (pointed = false)}
            onkeydown={press}
            {@attach view(loaded)}
          ></canvas>
        {/key}
        {#if candidates.length}
          <div class="candidates">
            {#key selected}
              <SpecialGoods
                goods={candidates}
                positions={candidatePositions}
                pageSize={999}
                hideLabels
                picker="Blocks that fit"
                {resolve}
                navigate={(id, view) => {
                  used('candidates');
                  navigate(id, view);
                }}
              />
            {/key}
          </div>
        {/if}
      {:else}
        <LoadingProgress title="Loading blocks…" />
      {/if}
    </div>
    {#if loaded}
      <div class="controls">
        <div class="sliders">
          {#each loaded.structure.data.controls as { key, min, max }, control (key)}
            {@const value = settings[control]!}
            <!-- Below the lowest value of a channel is "Not set". -->
            {@const lowest = key === 'tier' ? min : Math.max(0, min - 1)}
            <Slider
              label={capitalize(key)}
              value={value || lowest}
              min={lowest}
              {max}
              text={value ? String(value) : 'Not set'}
              title={`${min}~${max}`}
              change={(next) => change(control, key !== 'tier' && next === lowest ? 0 : next)}
            />
            {#if key === 'tier'}
              <Slider
                label="Layer"
                value={Math.min(layer, layers)}
                min={0}
                max={layers}
                text={layer ? String(Math.min(layer, layers)) : 'All'}
                title={`0~${layers}`}
                change={(next) => {
                  layer = next;
                  used('layer');
                  selected = undefined;
                  hovered = undefined;
                }}
              />
            {/if}
          {/each}
        </div>
        {#if hasHatches}
          <button
            class="mc-button icon-button"
            aria-pressed={showHatches}
            title="Toggle hatch position highlight"
            aria-label="Toggle hatch position highlight"
            onclick={() => {
              showHatches = !showHatches;
              used('hatches');
              selected = undefined;
            }}>H</button
          >
        {/if}
      </div>
    {/if}
  </div>
{/if}

{#if tooltip && hovered}
  {#if tooltip.entry}
    <FloatingCatalogTooltip
      entry={tooltip.entry}
      x={hovered.x}
      y={hovered.y}
      notes={tooltip.notes}
    />
  {:else}
    <FloatingTooltip x={hovered.x} y={hovered.y}>
      {tooltip.name}
      {#each tooltip.notes as note (note)}<br />{note}{/each}
    </FloatingTooltip>
  {/if}
{/if}

<style>
  .multiblock {
    display: grid;
    grid-template-columns: 96px minmax(0, 1fr);
    grid-template-areas: 'components scene' 'components controls';
    grid-template-rows: auto 1fr;
    gap: var(--space-3);
  }
  .components {
    grid-area: components;
    min-width: 0;
  }
  .scene {
    grid-area: scene;
    position: relative;
    display: grid;
    height: min(560px, 62vh);
    min-height: 300px;
  }
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    cursor: grab;
    touch-action: none;
  }
  canvas:active {
    cursor: grabbing;
  }
  canvas:focus-visible {
    outline: 2px solid var(--color-focus);
  }
  canvas.pointed {
    outline: none;
  }
  .candidates {
    position: absolute;
    top: 8px;
    right: 8px;
    max-width: calc(100% - 16px);
    overflow-x: auto;
  }
  .controls {
    grid-area: controls;
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
  }
  .sliders {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr));
    gap: var(--space-1) var(--space-2);
    min-width: 0;
  }
  @media (max-width: 800px) {
    .multiblock {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas: 'scene' 'controls' 'components';
      grid-template-rows: none;
    }
    .scene {
      height: min(420px, 55vh);
    }
  }
</style>
