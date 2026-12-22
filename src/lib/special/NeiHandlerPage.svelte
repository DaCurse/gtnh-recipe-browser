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
  import type { RenderSlots } from './neiPage';
  import type { SpecialRecord, SpecialResolver } from './specialData';
  import QuestIconButton from '../questbook/QuestIconButton.svelte';
  import { machineUiAsset, RECIPE_UI_SCALE as scale } from '../recipes/machineUi';
  import art from '../recipes/neiHandlerArt.json';
  import MobInfoHeader from './MobInfoHeader.svelte';
  import MinecraftText from '../ui/MinecraftText.svelte';
  import SlotSurface from '../ui/SlotSurface.svelte';
  import { mutedValue, nativeInk } from './nativeInk';
  import { nativePage } from './nativePages';
  import { nativeSlotGoods, nativeSlotPosition } from './neiPage';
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
  const goods = $derived(page?.slots.map(nativeSlotGoods) ?? []);
  const positions = $derived(page?.slots.map(nativeSlotPosition));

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
  <div class="scroll">
    <div
      class="stage"
      style:width={page.width * scale + 'px'}
      style:height={page.height * scale + 'px'}
    >
      {#if crop}
        <div
          class="art"
          style:background-image={'url("' + machineUiAsset(art.atlas) + '")'}
          style:background-size={art.width * scale + 'px ' + art.height * scale + 'px'}
          style:background-position={-crop[0]! * scale + 'px ' + -crop[1]! * scale + 'px'}
          style:width={crop[2]! * scale + 'px'}
          style:height={(page.artHeight ?? crop[3]!) * scale + 'px'}
        ></div>
      {/if}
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
          style:font-size={line.small ? undefined : 8 * scale + 'px'}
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
  <Layout {record} {resolve} {renderSlots} />
{:else if category === 'oreProcessing' || category === 'gt-material-tools' || category === 'gt-material-parts'}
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
    max-width: 100%;
    overflow: auto;
  }
  .stage {
    position: relative;
    margin: auto;
  }
  .art,
  .grid {
    position: absolute;
    image-rendering: pixelated;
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
