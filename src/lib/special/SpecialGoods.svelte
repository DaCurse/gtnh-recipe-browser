<script lang="ts">
  import { ItemTouch } from '../items/itemTouch.svelte';
  import { resolveCatalogVariant } from '../catalog/catalogVariants';
  import CatalogVariantIcon from '../catalog/CatalogVariantIcon.svelte';
  import FloatingCatalogTooltip from '../tooltips/FloatingCatalogTooltip.svelte';
  import ItemIcon from '../items/ItemIcon.svelte';
  import SlotSurface from '../ui/SlotSurface.svelte';
  import MinecraftText from '../ui/MinecraftText.svelte';
  import { parseMinecraftCodes } from '../ui/minecraftText';
  import { machineUiAsset, RECIPE_UI_SCALE, type UiSlot } from '../recipes/machineUi';
  import { oreCycle } from '../items/oreCycle';
  import {
    boundedSpecialPage,
    displaySpecialAmount,
    type SpecialGoods,
    type SpecialResolver,
  } from './specialData';
  import type { CatalogBrowseEntry, CatalogEntry, RecipeView } from '../types';

  let {
    goods,
    resolve,
    navigate,
    label,
    pageSize = 12,
    showChance = true,
    nativeChance = false,
    showAmounts = true,
    wrapLabels = false,
    horizontal = false,
    rows = false,
    rowSeparator,
    rowSeparatorColor,
    hideLabels = false,
    positions,
    grid,
    joined = false,
    nativeBackground = false,
    detailNotes = joined,
  }: {
    goods: readonly SpecialGoods[];
    resolve: SpecialResolver;
    navigate: (id: string, view: RecipeView) => void;
    label?: string;
    pageSize?: number;
    showChance?: boolean;
    nativeChance?: boolean;
    showAmounts?: boolean;
    /** Keep long loot-table names and Fortune summaries readable instead of ellipsizing them. */
    wrapLabels?: boolean;
    /** Render a single goods slot and its caption on one line for stat rows. */
    horizontal?: boolean;
    /** Native quest-style rows: a slot followed by its formatted item name. */
    rows?: boolean;
    rowSeparator?: string;
    rowSeparatorColor?: string;
    /** Omit the caption under the slot when the parent supplies row text. */
    hideLabels?: boolean;
    positions?: (UiSlot & {
      fluidRegion?: [number, number];
      /** Fluid height of each alternative. Without it the fluid fills the region. */
      fluidLevels?: number[];
      fromTop?: boolean;
      /** Icons the handler draws smaller than a slot, or from a picture of its own. */
      iconSize?: number;
      picture?: { sheet: string; index: number; count: number };
    })[];
    grid?: { columns: number; rows: number };
    /** Responsive adjacent slots, without item captions. */
    joined?: boolean;
    nativeBackground?: boolean;
    /** Put amounts, chances and weights into the tooltip. */
    detailNotes?: boolean;
  } = $props();

  let availableWidth = $state(432);
  let page = $state(0);
  const touch = new ItemTouch();
  let tooltipGoods = $state.raw<SpecialGoods>();
  let tooltipX = $state(0);
  let tooltipY = $state(0);
  let chooserOpen = $state(false);
  let chosenItemId = $state('');
  let chosenGroupId = $state('');
  const safePageSize = $derived(Math.max(1, Math.floor(pageSize)));
  const pageCount = $derived(Math.max(1, Math.ceil(goods.length / safePageSize)));
  const visible = $derived(boundedSpecialPage(goods, page, safePageSize));
  const slotGrid = $derived(
    grid ??
      (joined
        ? {
            columns: Math.max(1, Math.min(9, visible.length, Math.floor(availableWidth / 48))),
            rows: Math.ceil(
              visible.length /
                Math.max(1, Math.min(9, visible.length, Math.floor(availableWidth / 48))),
            ),
          }
        : undefined),
  );
  const tooltipEntry = $derived(
    tooltipGoods ? resolve(tooltipGoods.oreDictionaryId ?? displayId(tooltipGoods)) : undefined,
  );
  const tooltipNotes = $derived(tooltipGoods ? itemNotes(tooltipGoods) : undefined);
  const chosenItem = $derived(chosenItemId ? resolve(chosenItemId) : undefined);
  const chosenGroup = $derived(chosenGroupId ? resolve(chosenGroupId) : undefined);

  $effect(() => {
    if (page >= pageCount) page = pageCount - 1;
  });

  function showPointerTooltip(event: PointerEvent, item: SpecialGoods) {
    if (event.pointerType === 'touch') return;
    tooltipGoods = item;
    tooltipX = event.clientX;
    tooltipY = event.clientY;
  }

  function movePointerTooltip(event: PointerEvent) {
    if (!tooltipGoods || event.pointerType === 'touch') return;
    tooltipX = event.clientX;
    tooltipY = event.clientY;
  }

  function showFocusTooltip(event: FocusEvent, item: SpecialGoods) {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    tooltipGoods = item;
    tooltipX = rect.right;
    tooltipY = rect.bottom;
  }

  function displayId(item: SpecialGoods): string {
    return item.alternatives?.length
      ? item.alternatives[$oreCycle % item.alternatives.length]!
      : item.goodsId;
  }

  function iconId(item: SpecialGoods): string {
    return item.oreDictionaryId ?? displayId(item);
  }

  function oreDictionaryIcon(
    entry: CatalogEntry,
    alternatives?: string[],
  ):
    | {
        browse: CatalogBrowseEntry;
        exactEntries: ReadonlyMap<string, CatalogEntry>;
      }
    | undefined {
    const members = entry.kind === 'oreDict' ? entry.members : alternatives;
    if (!members || members.length === 0) return undefined;
    const exactEntries = new Map<string, CatalogEntry>();
    for (const memberId of members) {
      const member = resolve(memberId);
      if (member) exactEntries.set(memberId, member);
    }
    if (exactEntries.size === 0) return undefined;
    return {
      browse: {
        ...entry,
        variantIds: [...exactEntries.keys()],
        variantCount: exactEntries.size,
        variantKind: 'exact',
      },
      exactEntries,
    };
  }

  function displayLabel(item: SpecialGoods, entry: CatalogEntry): string {
    // Older sidecars stored CropsNH's internal crop ID as an explicit label.
    // Prefer the resolved catalog display name for those IDs while preserving
    // meaningful labels on loot groups, dimensions, and machine roles.
    if (
      !item.label ||
      item.label === item.goodsId ||
      /^(?:[ifo]):/i.test(item.label) ||
      /^cropsnh(?:[:_]|$)/i.test(item.label)
    )
      return entry.name;
    return item.label;
  }

  function inspect(item: SpecialGoods, view: RecipeView, exactId = displayId(item)) {
    const id = exactId;
    // A semantic soil/subsoil entry already points at the ore-dictionary
    // catalog row. Opening a chooser with the same row twice is noisy and
    // misleading; concrete goods with an ore-dictionary alternative still
    // use the chooser.
    if (item.oreDictionaryId && resolve(item.oreDictionaryId)) {
      hideTooltip();
      if (id !== item.oreDictionaryId) {
        chosenItemId = id;
        chosenGroupId = item.oreDictionaryId;
        chooserOpen = true;
        return;
      }
    }
    if (id) navigate(id, view);
  }

  function choose(id: string, view: RecipeView) {
    chooserOpen = false;
    navigate(id, view);
  }

  function chanceLabel(item: SpecialGoods): string {
    if (nativeChance) {
      for (const note of item.tooltipNotes ?? []) {
        const match = /^Chance:\s*(\d+(?:[.,]\d+)?%)$/i.exec(
          parseMinecraftCodes(note).plainText.trim(),
        );
        if (match) return match[1]!;
      }
    }
    if (item.chance === undefined) return '';
    // NEI pages print two decimals.
    return nativeChance
      ? `${(Math.min(1, item.chance <= 1 ? item.chance : item.chance / 100) * 100).toFixed(2)}%`
      : `${percentValue(item.chance)}%`;
  }

  function percentValue(value: number): string {
    const percent = value <= 1 ? value * 100 : value;
    const bounded = Math.min(100, Math.max(0, percent));
    return String(Number(bounded.toFixed(2)));
  }

  function fortuneLabel(item: SpecialGoods): string {
    const fortune =
      'fortune' in item && Array.isArray(item.fortune)
        ? item.fortune.filter((value): value is number => typeof value === 'number').slice(0, 4)
        : [];
    return fortune.length === 4 ? `F0–F3 ${fortune.map(percentValue).join(' · ')}%` : '';
  }

  function itemNotes(item: SpecialGoods): string[] | undefined {
    if (positions?.[goods.indexOf(item)]?.fluidRegion && item.amount !== undefined) {
      return [...(item.tooltipNotes ?? []), `Amount: ${item.amount.toLocaleString()} mB`];
    }
    if (!detailNotes) return item.tooltipNotes;
    const amount =
      item.minAmount !== undefined || item.maxAmount !== undefined
        ? `${item.minAmount ?? item.maxAmount}–${item.maxAmount ?? item.minAmount}`
        : item.amount;
    return [
      ...(item.tooltipNotes ?? []),
      ...(amount !== undefined ? [`Amount: ${amount}`] : []),
      ...(item.chance !== undefined ? [`Chance: ${chanceLabel(item)}`] : []),
      ...(fortuneLabel(item) ? [fortuneLabel(item)] : []),
      ...(item.weight !== undefined ? [`Weight: ${item.weight}`] : []),
      ...(item.limit !== undefined ? [`Limit: ${item.limit}`] : []),
    ];
  }

  function hideTooltip() {
    tooltipGoods = undefined;
  }
</script>

{#if goods.length > 0 || grid}
  <section
    class:wrap-labels={wrapLabels}
    class:horizontal
    class:rows
    class:hide-labels={hideLabels || joined}
    bind:clientWidth={availableWidth}
    class="special-goods"
    aria-label={label ?? 'Goods'}
  >
    {#if label}<div class="special-goods-label">{label}</div>{/if}
    <div
      class="special-goods-grid"
      class:positioned={Boolean(positions)}
      class:slotted={Boolean(slotGrid)}
      class:native-background={nativeBackground}
      style:grid-template-columns={slotGrid ? `repeat(${slotGrid.columns},48px)` : undefined}
      style:grid-template-rows={slotGrid ? `repeat(${slotGrid.rows},48px)` : undefined}
      style:width={positions
        ? `${Math.max(...positions.map((slot) => slot.pos[0] + 18)) * RECIPE_UI_SCALE}px`
        : undefined}
      style:height={positions
        ? `${Math.max(...positions.map((slot) => slot.pos[1] + 18)) * RECIPE_UI_SCALE}px`
        : undefined}
    >
      {#if slotGrid}<SlotSurface width={slotGrid.columns * 18} height={slotGrid.rows * 18} />{/if}
      {#each visible as item, itemIndex (`${itemIndex}:${item.goodsId}:${item.role ?? ''}:${item.amount ?? ''}`)}
        {@const touchKey = `${page}:${itemIndex}:${item.goodsId}`}
        {@const position = positions?.[itemIndex]}
        {@const fluidRegion = position?.fluidRegion}
        {@const entry = resolve(displayId(item))}
        {@const iconEntry = resolve(iconId(item)) ?? entry}
        {@const oreIcon = iconEntry ? oreDictionaryIcon(iconEntry, item.alternatives) : undefined}
        {@const displayed = touch.display(
          touchKey,
          oreIcon ? resolveCatalogVariant(oreIcon.browse, oreIcon.exactEntries, $oreCycle) : entry,
        )}
        {@const fortune = fortuneLabel(item)}
        {@const chance = showChance ? chanceLabel(item) : ''}
        {#if rows && rowSeparator && itemIndex > 0}<span
            class="special-row-separator"
            style:color={rowSeparatorColor}>{rowSeparator}</span
          >{/if}
        {#if entry && displayed}
          {@const choice = Math.max(0, item.alternatives?.indexOf(displayed.id) ?? 0)}
          {@const steady =
            item.minAmount !== undefined && item.minAmount === item.maxAmount
              ? item.minAmount
              : undefined}
          {@const ranged =
            steady === undefined && (item.minAmount !== undefined || item.maxAmount !== undefined)}
          {@const stackAmount = steady ?? item.alternativeAmounts?.[choice] ?? item.amount}
          {@const region =
            fluidRegion ??
            (position?.iconSize ? [position.iconSize, position.iconSize] : undefined)}
          {@const fluidColumns = Math.ceil((fluidRegion?.[0] ?? 0) / 16)}
          {@const fluidHeight = fluidRegion
            ? (position?.fluidLevels?.[choice] ?? fluidRegion[1])
            : 0}
          {@const amount =
            ((nativeBackground || item.alternativeAmounts || steady !== undefined) &&
              stackAmount === 1) ||
            (stackAmount === 0 && entry.kind === 'fluid')
              ? undefined
              : stackAmount}
          <div
            class="special-good-cell"
            data-goods-id={item.goodsId}
            class:sized-cell={Boolean(region)}
            style:left={position ? `${position.pos[0] * RECIPE_UI_SCALE}px` : undefined}
            style:top={position ? `${position.pos[1] * RECIPE_UI_SCALE}px` : undefined}
            style:--region-width={region ? `${region[0]! * RECIPE_UI_SCALE}px` : undefined}
            style:--region-height={region ? `${region[1]! * RECIPE_UI_SCALE}px` : undefined}
          >
            <button
              class:sized-region={Boolean(region)}
              class:ore-dictionary={Boolean(item.oreDictionaryId)}
              class="special-good"
              use:touch.action={{
                key: touchKey,
                entry: displayed,
                clearHover: hideTooltip,
                notes: itemNotes(item),
                activate: (frozen) =>
                  inspect(
                    item,
                    'recipes',
                    entry.id === item.oreDictionaryId ? entry.id : frozen.id,
                  ),
                hold:
                  item.oreDictionaryId &&
                  resolve(item.oreDictionaryId) &&
                  entry.id !== item.oreDictionaryId
                    ? (frozen) => inspect(item, 'recipes', frozen.id)
                    : undefined,
                navigate,
              }}
              aria-label={`${displayed.name}${item.amount !== undefined ? `, ${item.amount}` : ''}`}
              onpointerenter={(event) => showPointerTooltip(event, item)}
              onpointermove={movePointerTooltip}
              onpointerleave={hideTooltip}
              onfocus={(event) => showFocusTooltip(event, item)}
              onblur={hideTooltip}
              onclick={() => inspect(item, 'recipes')}
              oncontextmenu={(event) => {
                event.preventDefault();
                inspect(item, 'usages');
              }}
            >
              <div class="special-slot">
                {#if !nativeBackground && !slotGrid}<SlotSurface
                    width={18}
                    height={18}
                    fluid={entry.kind === 'fluid'}
                  />{/if}
                <div class="special-slot-content">
                  {#if fluidRegion}
                    <div
                      class="fluid-tiles"
                      class:from-top={position?.fromTop}
                      style:height={`${fluidHeight * RECIPE_UI_SCALE}px`}
                      style:grid-template-columns={`repeat(${fluidColumns}, ${16 * RECIPE_UI_SCALE}px)`}
                    >
                      {#each Array(Math.ceil(fluidHeight / 16) * fluidColumns).keys() as tile (tile)}
                        <ItemIcon {entry} size={16 * RECIPE_UI_SCALE} frame={false} unpadded />
                      {/each}
                    </div>
                  {:else if position?.picture}
                    {@const { sheet, index, count } = position.picture}
                    <div
                      class="picture"
                      style:background-image={`url("${machineUiAsset(sheet)}")`}
                      style:background-size={`${count * 100}% 100%`}
                      style:background-position={`${(index / (count - 1)) * 100}% 0`}
                    ></div>
                  {:else if oreIcon}
                    <CatalogVariantIcon
                      entry={oreIcon.browse}
                      exactEntries={oreIcon.exactEntries}
                      size={48}
                      frame={false}
                      frozen={touch.frozen(touchKey)}
                    />
                  {:else}
                    <ItemIcon
                      {entry}
                      size={position?.iconSize ? position.iconSize * RECIPE_UI_SCALE : 48}
                      frame={false}
                      unpadded={position?.iconSize !== undefined}
                    />
                  {/if}
                </div>
                {#if showAmounts && !fluidRegion && (amount !== undefined || ranged)}
                  <span
                    class="special-amount"
                    class:non-consumable={amount === 0 && entry.kind !== 'fluid'}
                    class:fluid-amount={entry.kind === 'fluid'}
                    >{amount === 0 && entry.kind !== 'fluid'
                      ? 'NC'
                      : ranged
                        ? `${item.minAmount ?? item.maxAmount}–${item.maxAmount ?? item.minAmount}`
                        : displaySpecialAmount(amount, entry.kind === 'fluid')}</span
                  >
                {/if}
                {#if chance}
                  <span class="special-chance">{chance}</span>
                {/if}
                {#if item.weight !== undefined && !nativeBackground}
                  <span class="special-weight">w {item.weight}</span>
                {/if}
              </div>
            </button>
            {#if !hideLabels && !joined}<small class="special-good-label"
                >{#if rows}<MinecraftText
                    text={displayLabel(item, entry)}
                    inline
                  />{:else}{displayLabel(item, entry)}{/if}</small
              >{/if}
            {#if fortune && !hideLabels && !joined}<small class="special-fortune">{fortune}</small
              >{/if}
          </div>
        {:else}
          <div class="special-good unresolved" title={item.goodsId}>
            <span>?</span>
            <small>{item.label ?? item.goodsId}</small>
          </div>
        {/if}
      {/each}
    </div>
    {#if pageCount > 1}
      <nav class="special-goods-pages" aria-label={`${label ?? 'Goods'} pages`}>
        <button
          class="mc-button"
          disabled={page === 0}
          onclick={() => (page -= 1)}
          aria-label="Previous goods">‹</button
        >
        <span>{page + 1} / {pageCount}</span>
        <button
          class="mc-button"
          disabled={page >= pageCount - 1}
          onclick={() => (page += 1)}
          aria-label="Next goods">›</button
        >
      </nav>
    {/if}
  </section>
{/if}

{#if !chooserOpen && tooltipEntry}
  <FloatingCatalogTooltip
    entry={tooltipEntry}
    x={tooltipX}
    y={tooltipY}
    action={tooltipGoods?.oreDictionaryId
      ? 'Left-click: Recipes · Right-click: Usages · Ore dictionary'
      : 'Left-click: Recipes · Right-click: Usages'}
    notes={tooltipNotes}
  />
{/if}

<svelte:window
  onkeydown={(event) => {
    if (chooserOpen && event.key === 'Escape') chooserOpen = false;
  }}
/>

{#if chooserOpen && chosenItem && chosenGroup}
  <div
    class="special-choice-scrim"
    role="presentation"
    onclick={(event) => {
      if (event.currentTarget === event.target) chooserOpen = false;
    }}
  >
    <div
      class="special-choice"
      role="dialog"
      aria-modal="true"
      aria-label="Choose special-data destination"
    >
      <button class="special-choice-close" onclick={() => (chooserOpen = false)} aria-label="Close"
        >×</button
      >
      <p>ORE DICTIONARY ENTRY</p>
      <h2>What do you want to inspect?</h2>
      <div class="special-choice-option">
        <ItemIcon entry={chosenItem} size={52} />
        <b>{chosenItem.name}</b>
        <span
          ><button class="mc-button" onclick={() => choose(chosenItem.id, 'recipes')}
            >Recipes</button
          ><button class="mc-button" onclick={() => choose(chosenItem.id, 'usages')}>Usages</button
          ></span
        >
      </div>
      <div class="special-choice-option">
        <ItemIcon entry={chosenGroup} size={52} />
        <b>{chosenGroup.name}</b>
        <span
          ><button class="mc-button" onclick={() => choose(chosenGroup.id, 'recipes')}
            >Recipes</button
          ><button class="mc-button" onclick={() => choose(chosenGroup.id, 'usages')}>Usages</button
          ></span
        >
      </div>
    </div>
  </div>
{/if}

<style>
  .special-goods {
    min-width: 0;
  }
  .special-goods-label {
    margin-bottom: 6px;
    color: var(--recipe-text);
    font-size: var(--text-2xs);
    font-weight: 700;
    letter-spacing: 0.65px;
    text-transform: uppercase;
  }
  .special-goods-grid.positioned {
    position: relative;
    display: block;
  }
  .positioned .special-good-cell {
    position: absolute;
    min-width: 0;
    width: 48px;
    height: 48px;
  }
  .positioned .sized-cell {
    width: var(--region-width);
    height: var(--region-height);
  }
  .special-goods-grid.slotted {
    position: relative;
    gap: 0;
    width: max-content;
  }
  .slotted .special-good-cell {
    position: relative;
    min-width: 0;
    width: 48px;
  }
  .special-goods-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(72px, 1fr));
    gap: 7px;
    min-width: 0;
  }
  .special-good-cell {
    width: max-content;
    min-width: 72px;
    max-width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-self: center;
    gap: 2px;
    text-align: center;
  }
  .special-good,
  .unresolved {
    position: relative;
    width: 48px;
    height: 48px;
    min-width: 48px;
    min-height: 48px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--neutral-89);
    cursor: pointer;
  }
  .special-slot {
    position: relative;
    isolation: isolate;
    width: 48px;
    height: 48px;
    flex: 0 0 48px;
  }
  .special-slot-content {
    position: relative;
    z-index: 1;
  }
  .special-good.ore-dictionary {
    border-color: var(--purple-55);
    box-shadow:
      0 0 0 1px var(--purple-55-a33),
      0 0 8px var(--purple-63-a40);
    animation: ore-dictionary-pulse 1.8s ease-in-out infinite;
  }
  .special-good:hover,
  .special-good:focus-visible {
    background: var(--neutral-32);
    filter: brightness(1.08);
    outline: 0;
  }
  .native-background .special-good:hover,
  .native-background .special-good:focus-visible {
    background: transparent;
  }
  .sized-region,
  .sized-region .special-slot {
    width: var(--region-width);
    height: var(--region-height);
    min-width: 0;
    min-height: 0;
    flex-basis: auto;
  }
  .sized-region {
    border: 0;
    flex: none;
  }
  .sized-region .special-slot-content {
    height: 100%;
  }
  .picture {
    width: var(--region-width);
    height: var(--region-height);
  }
  .fluid-tiles {
    display: grid;
    width: var(--region-width);
    overflow: hidden;
    position: absolute;
    bottom: 0;
    left: 0;
  }
  .fluid-tiles.from-top {
    top: 0;
    bottom: auto;
  }
  .special-good:focus-visible {
    border-color: var(--color-border-strong);
  }
  .special-good-label,
  .unresolved small {
    width: max-content;
    max-width: 100%;
    overflow: hidden;
    color: var(--recipe-text);
    font-size: 9px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .special-good-cell .special-fortune {
    width: max-content;
    max-width: 100%;
    overflow: hidden;
    color: var(--gold-83);
    font-size: 8px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .special-amount,
  .special-chance,
  .special-weight {
    position: absolute;
    z-index: 2;
    padding: 0;
    color: var(--color-text-strong);
    font:
      18px/18px Minecraft,
      monospace;
    text-shadow: 2px 2px var(--mc-text-shadow);
    pointer-events: none;
  }
  .special-amount.fluid-amount {
    left: 1px;
    right: auto;
  }
  .special-amount {
    right: 1px;
    bottom: 1px;
  }
  .special-amount.non-consumable {
    left: 1px;
    right: auto;
    top: 1px;
    bottom: auto;
    color: var(--gold-89);
    font-size: 9px;
    line-height: 13px;
  }
  .special-chance {
    left: 1px;
    top: 1px;
    max-width: calc(100% - 2px);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 9px;
    line-height: 13px;
    color: var(--mc-e);
    font-family: Minecraft, monospace;
    font-weight: 400;
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  .special-weight {
    left: 1px;
    bottom: 1px;
    color: var(--color-text-secondary);
    font:
      9px/13px Minecraft,
      monospace;
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  .unresolved {
    flex-direction: column;
    justify-content: center;
    border-color: var(--neutral-43);
    color: var(--neutral-78);
    cursor: default;
  }
  .unresolved > span {
    font-size: 27px;
  }
  .special-goods-pages {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    margin-top: 8px;
  }
  .special-goods-pages span {
    color: var(--color-text-subtle);
    font-size: var(--text-xs);
  }
  .special-goods.wrap-labels .special-goods-grid {
    grid-template-columns: repeat(auto-fit, minmax(96px, 1fr));
  }
  .special-goods.wrap-labels .special-good-cell {
    width: 100%;
    max-width: none;
  }
  .special-goods.wrap-labels .special-good-label,
  .special-goods.wrap-labels .special-fortune,
  .special-goods.wrap-labels .unresolved small {
    width: 100%;
    max-width: none;
    overflow: visible;
    text-overflow: clip;
    white-space: normal;
    overflow-wrap: anywhere;
    line-height: 1.2;
  }
  .special-goods.horizontal .special-goods-grid {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-start;
    gap: 0;
  }
  .special-goods.horizontal .special-good-cell {
    width: auto;
    min-width: 48px;
    max-width: none;
    flex-direction: row;
    justify-self: initial;
  }
  .special-goods.horizontal .special-good {
    flex: 0 0 48px;
  }
  .special-goods.horizontal .special-good-label {
    display: none;
  }
  .special-goods.horizontal .special-fortune {
    display: none;
  }
  .special-goods.horizontal.hide-labels .special-good-cell {
    min-width: 48px;
  }
  .special-goods.rows .special-goods-grid {
    display: flex;
    flex-direction: column;
    gap: 10px;
    align-items: stretch;
  }
  .special-goods.rows .special-good-cell {
    width: 100%;
    min-width: 0;
    flex-direction: row;
    align-items: center;
    gap: 12px;
    text-align: left;
  }
  .special-goods.rows .special-good {
    flex: 0 0 48px;
  }
  .special-row-separator {
    width: 48px;
    flex: none;
    text-align: center;
    font:
      16px/24px Minecraft,
      monospace;
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  .special-goods.rows .special-good-label {
    width: auto;
    min-width: 0;
    white-space: normal;
    overflow-wrap: anywhere;
    font:
      18px/1.35 Minecraft,
      monospace;
    color: var(--neutral-80);
    text-shadow: 2px 2px var(--neutral-25);
  }
  .special-choice-scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: grid;
    place-items: center;
    padding: 18px;
    background: var(--neutral-12-a80);
    backdrop-filter: blur(6px);
  }
  .special-choice {
    position: relative;
    width: min(560px, 100%);
    padding: 26px;
    border: 1px solid var(--neutral-43);
    border-radius: var(--radius-lg);
    background: var(--color-surface);
    box-shadow: 0 30px 90px var(--black);
  }
  .special-choice > p {
    margin: 0 40px 7px 0;
    color: var(--neutral-74);
    font:
      9px/13px Minecraft,
      monospace;
    letter-spacing: 0;
  }
  .special-choice h2 {
    margin: 0 40px 18px 0;
    color: var(--color-text);
    font:
      18px/24px Minecraft,
      monospace;
  }
  .special-choice-close {
    position: absolute;
    top: 8px;
    right: 8px;
    width: 40px;
    height: 40px;
    border: 0;
    background: none;
    color: var(--neutral-78);
    font-size: 25px;
    cursor: pointer;
  }
  .special-choice-option {
    display: grid;
    grid-template-columns: 52px minmax(0, 1fr) auto;
    align-items: center;
    gap: 10px;
    padding: 10px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-raised);
  }
  .special-choice-option + .special-choice-option {
    margin-top: 9px;
  }
  .special-choice-option b {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .special-choice-option span {
    display: flex;
    gap: 6px;
  }
  .special-choice-option button {
    min-height: 40px;
    padding: 0 9px;
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-md);
    background: var(--neutral-35);
    color: var(--neutral-92);
    cursor: pointer;
  }
  .special-choice-option button:first-child {
    background: var(--neutral-87);
    color: var(--neutral-21);
  }
  @keyframes ore-dictionary-pulse {
    0%,
    100% {
      box-shadow:
        0 0 0 1px var(--purple-55-a33),
        0 0 5px var(--purple-63-a27);
    }
    50% {
      box-shadow:
        0 0 0 1px var(--purple-75-a67),
        0 0 13px var(--purple-70-a60);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .special-good.ore-dictionary {
      animation: none;
    }
  }
  @media (max-width: 600px) {
    .special-choice {
      padding: 22px 14px;
    }
    .special-choice-option {
      grid-template-columns: 52px minmax(0, 1fr);
    }
    .special-choice-option span {
      grid-column: 1/-1;
    }
    .special-choice-option button {
      flex: 1;
    }
  }
</style>
