<script module lang="ts">
  import InfernalDropsLayout from './InfernalDropsLayout.svelte';
  import WorldgenLootLayout from './WorldgenLootLayout.svelte';

  // Handlers with artwork of their own around the slots. World-gen loot has a
  // native scene; this layout only serves datasets exported before that capture.
  const layouts = new Map([
    ['infernal-drops', InfernalDropsLayout],
    ['worldgenLoot', WorldgenLootLayout],
  ]);
</script>

<script lang="ts">
  import type { RecipeView } from '../types';
  import type { QuestLinksRepository } from '../questbook/linksRepository';
  import type { OreScene } from './oreDiagram';
  import type { NeiPage, RenderSlots } from './neiPage';
  import type { SpecialRecord, SpecialResolver } from './specialData';
  import QuestIconButton from '../questbook/QuestIconButton.svelte';
  import { machineUiAsset, RECIPE_UI_SCALE as scale } from '../recipes/machineUi';
  import art from '../recipes/neiHandlerArt.json';
  import MobInfoHeader from './MobInfoHeader.svelte';
  import MinecraftText from '../ui/MinecraftText.svelte';
  import SlotSurface from '../ui/SlotSurface.svelte';
  import { fadeOverflow } from '../ui/fadeOverflow';
  import { mutedValue, nativeInk } from './nativeInk';
  import { nativePage } from './nativePages';
  import { nativeIcon, nativeSlotGoods, nativeSlotPosition } from './neiPage';
  import OreProcessingDiagram from './OreProcessingDiagram.svelte';
  import SpecialGoods from './SpecialGoods.svelte';

  let {
    record,
    category,
    iconLabel,
    questLinks,
    openQuest,
    questLinksLoading,
    resolve,
    navigate,
  }: {
    record: SpecialRecord;
    category: string;
    iconLabel: string;
    questLinks?: QuestLinksRepository;
    openQuest?: (id: string) => void;
    questLinksLoading: boolean;
    resolve: SpecialResolver;
    navigate: (id: string, view: RecipeView) => void;
  } = $props();

  const Layout = $derived(layouts.get(category));
  const nativeScene = $derived((record.payload as { nativeScene?: OreScene }).nativeScene);
  const inputGoods = $derived(record.inputs ?? []);
  const outputGoods = $derived(record.outputs ?? []);
  const crops: Record<string, number[]> = art.handlers;
  const page = $derived(nativePage(record, resolve));
  const crop = $derived(page?.artKey ? crops[page.artKey] : undefined);
  const linkedQuest = $derived(page?.quest ? questLinks?.quests.get(page.quest.id) : undefined);
  const questSource = $derived(
    (record.payload as { view?: RecipeView }).view === 'usages' ? 'item_usages' : 'item_recipes',
  );
  const icons = $derived(page?.icons?.map(nativeIcon) ?? []);
  const goods = $derived([
    ...(page?.slots.map(nativeSlotGoods) ?? []),
    ...icons.map((icon) => icon.goods),
  ]);
  const positions = $derived([
    ...(page?.slots.map(nativeSlotPosition) ?? []),
    ...icons.map((icon) => icon.position),
  ]);
  /** The parts of the handler art this page shows, by default all of it. */
  const pieces = $derived.by((): NonNullable<NeiPage['pieces']> => {
    if (!page || !crop) return [];
    const height = page.artHeight ?? crop[3]!;
    return page.pieces ?? [{ from: [0, 0, crop[2]!, height], to: [0, 0] }];
  });

  function fit(node: HTMLElement, width?: number) {
    if (!width) return;
    const squeeze = () => {
      node.style.scale = `${Math.min(1, (width * scale) / node.offsetWidth)} 1`;
    };
    squeeze();
    void document.fonts.ready.then(squeeze);
  }
</script>

{#snippet renderSlots(options: Parameters<RenderSlots>[0])}
  <SpecialGoods {...options} {resolve} {navigate} />
{/snippet}
{#if nativeScene}
  <OreProcessingDiagram scene={nativeScene} label={iconLabel} {resolve} {navigate} />
{:else if page}
  <div class="scroll" class:framed={page.framed} use:fadeOverflow>
    <div
      class="stage"
      style:width={page.width * scale + 'px'}
      style:height={page.height * scale + 'px'}
    >
      {#if page.framed}
        {@const width = page.width + 4}
        {@const height = page.height - 4}
        <svg
          class="frame"
          viewBox={`0 0 ${width} ${height}`}
          style:left={-2 * scale + 'px'}
          style:width={width * scale + 'px'}
          style:height={height * scale + 'px'}
          aria-hidden="true"
        >
          <path class="frame-light" d={`M2 1.5H${width - 2}M1.5 2V${height - 2}`} />
          <path
            class="frame-shade"
            d={`M2 ${height - 1.5}H${width - 2}M${width - 1.5} 2V${height - 2}`}
          />
          <path
            d={`M2 .5H${width - 2}M2 ${height - 0.5}H${width - 2}M.5 2V${height - 2}M${width - 0.5} 2V${height - 2}M1 1.5h1M${width - 2} 1.5h1M1 ${height - 1.5}h1M${width - 2} ${height - 1.5}h1`}
          />
        </svg>
      {/if}
      {#each pieces as { from: [x, y, width, height], to: [left, top] }, index (index)}
        <div
          class="art"
          class:ink={page.inkArt}
          style:background-image={'url("' + machineUiAsset(art.atlas) + '")'}
          style:background-size={art.width * scale + 'px ' + art.height * scale + 'px'}
          style:background-position={-(crop![0]! + x) * scale +
            'px ' +
            -(crop![1]! + y) * scale +
            'px'}
          style:left={left * scale + 'px'}
          style:top={top * scale + 'px'}
          style:width={width * scale + 'px'}
          style:height={height * scale + 'px'}
        ></div>
      {/each}
      {#if page.background}
        <img
          class="art"
          src={machineUiAsset(page.background)}
          alt=""
          style:width={page.width * scale + 'px'}
        />
      {/if}
      {#each page.grids ?? [] as grid, index (index)}
        <div
          class="grid"
          style:left={grid.x * scale + 'px'}
          style:top={grid.y * scale + 'px'}
          style:width={grid.columns * 18 * scale + 'px'}
          style:height={grid.rows * 18 * scale + 'px'}
        >
          <SlotSurface width={grid.columns * 18} height={grid.rows * 18} />
        </div>
      {/each}
      {#if page.manaBar}
        <div
          class="mana-bar"
          style:left={page.manaBar.x * scale + 'px'}
          style:top={page.manaBar.y * scale + 'px'}
          style:background-image={'url("' + machineUiAsset('botania-mana-bar-nei.png') + '")'}
        >
          <span style:width={page.manaBar.fill * scale + 'px'}></span>
        </div>
      {/if}
      {#each page.gauges ?? [] as gauge, index (index)}
        <div
          class="gauge"
          role="img"
          aria-label={gauge.note}
          title={gauge.note}
          style:left={gauge.x * scale + 'px'}
          style:top={gauge.y * scale + 'px'}
          style:width={gauge.width * scale + 'px'}
          style:height={gauge.height * scale + 'px'}
          style:--level={1 - gauge.level}
        ></div>
      {/each}
      {#if page.lines}
        <svg class="lines" viewBox={`0 0 ${page.width} ${page.height}`} aria-hidden="true">
          {#each page.lines as { points: [x1, y1, x2, y2], color }, index (index)}
            <line {x1} {y1} {x2} {y2} data-ink={nativeInk(category, color)} />
          {/each}
        </svg>
      {/if}
      {#if page.quest && linkedQuest && questLinks && openQuest}
        {@const link = {
          quest: linkedQuest,
          repository: questLinks,
          openQuest,
          source: questSource,
        }}
        <div
          class="quest-title"
          style:bottom={(page.height - page.quest.nameY - 8) * scale + 'px'}
          style:font-size={8 * scale + 'px'}
        >
          <QuestIconButton {...link} text />
        </div>
        <div
          class="quest-icon"
          style:left={page.quest.icon[0] * scale + 'px'}
          style:top={page.quest.icon[1] * scale + 'px'}
        >
          <QuestIconButton {...link} />
        </div>
      {/if}
      {#if category === 'mob-info'}<MobInfoHeader {record} />{/if}
      {#each page.texts as line, index (index)}
        {@const quest = line.questId ? questLinks?.quests.get(line.questId) : undefined}
        {@const [label, value = line.value] = mutedValue(category, line.text)}
        {@const ink = nativeInk(category, line.color, line.text)}
        <span
          class="line"
          use:fit={line.fit}
          data-ink={ink}
          class:shadow={line.shadow ?? ink === undefined}
          class:quest={line.questId}
          class:centered={line.align === 'center'}
          class:muted={line.muted}
          class:small={line.small}
          style:left={line.x * scale + 'px'}
          style:top={line.y * scale + 'px'}
          style:max-width={line.questId ? (page.width - line.x) * scale + 'px' : undefined}
          style:font-size={line.small ? undefined : 8 * scale * (line.scale ?? 1) + 'px'}
          style:color={category === 'blood-magic-calcinator' && line.color !== undefined
            ? '#' + line.color.toString(16).padStart(6, '0')
            : undefined}
        >
          {#if quest && questLinks && openQuest}
            Quest: <QuestIconButton
              {quest}
              repository={questLinks}
              {openQuest}
              text="plain"
              source="vending"
            />
          {:else if line.questId && questLinksLoading}
            Loading quest info…
          {:else}
            <MinecraftText text={label} inline />{#if value}<span class="muted">{value}</span>{/if}
          {/if}
        </span>
      {/each}
      {#if goods.length}
        <SpecialGoods
          {goods}
          {positions}
          {resolve}
          {navigate}
          hideLabels
          nativeBackground
          detailNotes={page.slots.some((slot) => slot.goods)}
          showChance={page.showChance ?? false}
          nativeChance
          pageSize={goods.length}
        />
      {/if}
    </div>
  </div>
{:else if Layout}
  <Layout {record} {renderSlots} />
{:else if category === 'oreProcessing' || category.startsWith('gt-')}
  <p class="special-empty">No native ore-processing layout is available for this dataset.</p>
{:else}
  {#if inputGoods.length}<SpecialGoods
      goods={inputGoods}
      {resolve}
      {navigate}
      label="Inputs"
    />{/if}
  <SpecialGoods goods={outputGoods} {resolve} {navigate} label="Outputs" />
  {#if !inputGoods.length && !outputGoods.length}<p class="special-empty">
      No goods were recorded for this NEI page.
    </p>{/if}
{/if}

<style>
  .special-empty {
    margin: 0;
    font-size: var(--text-sm);
  }

  .scroll {
    container-type: inline-size;
    max-width: 100%;
    overflow: auto;
  }
  .scroll.framed {
    padding-inline: 6px;
  }
  .stage {
    position: relative;
    margin: auto;
  }
  .frame {
    position: absolute;
    top: 0;
    fill: none;
    stroke: var(--color-nei-frame);
    shape-rendering: crispEdges;
  }
  .frame-light {
    stroke: var(--color-nei-frame-light);
  }
  .frame-shade {
    stroke: var(--color-nei-frame-shade);
  }
  .art,
  .grid {
    position: absolute;
    image-rendering: pixelated;
  }
  .art.ink {
    /* The shadows thicken the faint strokes without blurring them. */
    filter: invert(1) drop-shadow(0 0 0 var(--color-text)) drop-shadow(0 0 0 var(--color-text));
  }
  .gauge {
    position: absolute;
    background: linear-gradient(var(--mc-c), var(--mc-e));
    clip-path: inset(calc(var(--level) * 100%) 0 0);
  }
  .lines {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
    color: var(--color-text-subtle);
    stroke: currentColor;
    stroke-width: 1;
    /* Behind the text and items, and as faint as in the game. */
    opacity: 0.5;
  }
  .mana-bar {
    position: absolute;
    width: calc(102 * 8px / 3);
    height: calc(5 * 8px / 3);
    background-size: 100% 100%;
    image-rendering: pixelated;
    opacity: 0.75;
  }
  .mana-bar::before {
    content: '';
    position: absolute;
    inset: calc(8px / 3);
    background: var(--neutral-51);
  }
  .mana-bar span {
    position: absolute;
    top: calc(8px / 3);
    left: calc(8px / 3);
    height: 8px;
    background: var(--blue-61);
  }
  .line {
    position: absolute;
    width: max-content;
    font-family: Minecraft, monospace;
    white-space: pre;
    line-height: 1;
    transform-origin: left;
    color: var(--recipe-text);
  }
  .small {
    font:
      var(--text-lg) / 1 system-ui,
      sans-serif;
  }
  .quest {
    display: flex;
    z-index: 1;
  }
  .quest :global(button) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .quest :global(.quest-text) {
    font-size: inherit;
    line-height: inherit;
    white-space: pre;
  }
  .quest-title,
  .quest-icon {
    position: absolute;
    z-index: 1;
  }
  .quest-title {
    display: flex;
    justify-content: center;
    /* On a phone, the part of the page that is in view. */
    width: min(100%, 100cqw);
    color: var(--recipe-title);
  }
  .quest-title :global(button) {
    text-align: center;
  }
  .quest-title :global(.quest-text) {
    font-size: inherit;
    line-height: 1.25;
  }
  .quest-title :global(.quest-text *) {
    text-decoration: underline;
  }
  .centered {
    translate: -50%;
  }
  .muted {
    color: var(--color-nei-bee-label);
  }
  .shadow {
    text-shadow: var(--recipe-shadow);
  }
  [data-ink='success'] {
    color: var(--color-success);
  }
  [data-ink='decay'] {
    color: var(--color-nei-decay-value);
  }
  [data-ink='label'] {
    color: var(--color-nei-assembly-label);
  }
  [data-ink='enchantment'] {
    color: var(--color-nei-enchantment);
  }
  [data-ink='muted'] {
    color: var(--color-nei-bee-label);
  }
  [data-ink='cost'] {
    color: var(--color-nei-arcane-cost);
  }
  [data-ink='light'] {
    color: var(--neutral-80);
  }
  [data-ink='warning'] {
    color: var(--color-nei-bee-warning);
  }
  [data-ink='red'] {
    color: var(--red-63);
  }
  [data-ink='infernal'] {
    color: var(--color-nei-infernal);
  }
  [data-ink='unstable'] {
    color: var(--mc-5);
  }
  [data-ink='caution'] {
    color: var(--mc-6);
  }
  [data-ink='loot'] {
    color: var(--color-nei-loot-label);
  }
  [data-ink='diagram'] {
    color: var(--color-nei-diagram-label);
  }
  [data-ink='white'] {
    color: var(--white);
  }
</style>
