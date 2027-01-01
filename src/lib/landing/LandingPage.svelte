<script lang="ts">
  import type { Snippet } from 'svelte';
  import { discovered } from '../shell/featureDiscovery.svelte';
  import ItemIcon from '../items/ItemIcon.svelte';
  import FloatingCatalogTooltip from '../tooltips/FloatingCatalogTooltip.svelte';
  import { CatalogTooltipHover } from '../tooltips/catalogTooltipHover.svelte';
  import ProgressBar from '../ui/ProgressBar.svelte';
  import { GLOSSARY, groupLabel, listPath, TOPIC_GROUPS } from '../topics/topicGroups';
  import AppFooter from '../shell/AppFooter.svelte';
  import FeatureLink from '../shell/FeatureLink.svelte';
  import VariantPicker from '../catalog/VariantPicker.svelte';
  import { resolveCatalogVariant } from '../catalog/catalogVariants';
  import { landingShowcase } from './landingShowcase';
  import { ItemTouch, openItemActions } from '../items/itemTouch.svelte';
  import { oreCycle } from '../items/oreCycle';
  import type { DatasetManifest } from '../dataset/datasetSchema';
  import type { CatalogBrowseEntry, CatalogEntry, RecipeView } from '../types';
  let {
    assetBase = import.meta.env.BASE_URL,
    exactEntries,
    families,
    loading = false,
    progress = 0,
    totals,
    failed,
    itemsUrl,
    finderHref,
    questHref,
    openQuests,
    openItems,
    openFinder,
    openNews,
    navigate,
  }: {
    assetBase?: string;
    exactEntries: ReadonlyMap<string, CatalogEntry>;
    families: CatalogBrowseEntry[];
    itemsUrl: string;
    finderHref: string;
    loading?: boolean;
    progress?: number;
    /** How much this version holds, known early while it loads. */
    totals?: DatasetManifest['totals'];
    /** Takes the place of the showcase when the items didn't load. */
    failed?: Snippet;
    questHref: string;
    openQuests: () => void;
    openItems: () => void;
    openFinder: () => void;
    openNews: () => void;
    navigate: (id: string, view: RecipeView) => void;
  } = $props();
  const rows = $derived(landingShowcase(families, exactEntries));
  const loadingShowcase = $derived(loading && rows.every((row) => row.length === 0));
  const loadingPercent = $derived(Math.max(0, Math.min(100, Math.round(progress))));
  const touch = new ItemTouch();
  let picker = $state<{ group: CatalogBrowseEntry; actions: boolean }>();
  function activate(family: CatalogBrowseEntry, entry: CatalogEntry, actions = false) {
    tooltip.clear();
    if (family.variantKind !== 'single') {
      picker = { group: families.find((entry) => entry.id === family.id) ?? family, actions };
    } else if (actions) openItemActions(entry, navigate);
    else navigate(entry.id, 'recipes');
  }
  function itemHref(id: string) {
    const url = new URL(itemsUrl);
    url.searchParams.delete('page');
    url.searchParams.set('item', id);
    url.searchParams.set('view', 'recipes');
    return url.href;
  }
  const tooltip = new CatalogTooltipHover();
  let tooltipFamily = $state<CatalogBrowseEntry>();
  const tooltipEntry = $derived(
    tooltip.entry && tooltipFamily
      ? touch.display(
          tooltipFamily.id,
          resolveCatalogVariant(tooltipFamily, exactEntries, $oreCycle),
        )
      : undefined,
  );
</script>

{#snippet count(value: number | undefined, digits: number)}
  {#if value}<span class="count">{value.toLocaleString()}</span
    >&nbsp;{:else if loading && !totals}<span
      class="count-placeholder"
      style:width={`${digits}ch`}
      aria-hidden="true"
    ></span>&nbsp;{/if}
{/snippet}

<main class="landing">
  <section class="hero" aria-labelledby="landing-title">
    <h1 id="landing-title"><span>GTNH</span> Recipe Browser</h1>
    <div class="intro">
      <p>
        Look things up in <span class="game">GregTech:&nbsp;New&nbsp;Horizons</span> without launching
        the game.
      </p>
      <p>
        Browse
        {@render count(totals?.searchableEntries, 6.5)}items and
        {@render count(totals?.recipes, 6.5)}recipes, and view
        {@render count(totals?.multiblocks, 3)}multiblock structures. Find recipes by their
        ingredients, follow a production chain, or explore the questbook.
      </p>
      <p>Switch between multiple supported GTNH versions, or download one to use offline.</p>
    </div>
    <div class="actions">
      <FeatureLink
        label="Open item catalogue"
        icon={`${assetBase}assets/navigation/items.png`}
        href={itemsUrl}
        primary
        onclick={openItems}
      />
      <FeatureLink
        label="Recipe Finder"
        icon={`${assetBase}assets/navigation/finder.png`}
        href={finderHref}
        undiscovered={!discovered.finder}
        onclick={openFinder}
      />
      <FeatureLink
        label="Questbook Browser"
        icon={`${assetBase}assets/navigation/quests.png`}
        href={questHref}
        undiscovered={!discovered.quests}
        onclick={openQuests}
      />
    </div>
  </section>
  <div class="landing-load" class:complete={!loading} aria-hidden={!loading}>
    <p role="status">Loading items. You can open them while this finishes.</p>
    <ProgressBar
      label="Item catalogue loading"
      value={loadingPercent > 0 ? loadingPercent : undefined}
    />
  </div>
  {#if failed}
    {@render failed()}
  {:else}
    <section class="showcase" aria-label="Explore GTNH items" aria-busy={loadingShowcase}>
      {#if loadingShowcase}
        <div class="showcase-loading" role="status" aria-label="Loading item catalogue">
          {#each rows.keys() as row (row)}
            <div class="row showcase-placeholder" aria-hidden="true"></div>
          {/each}
        </div>
      {:else}
        {#each rows as row, index (index)}
          <div class="row" class:reverse={index % 2 === 1}>
            <div class="track">
              {#each [0, 1] as copy (copy)}
                <div class="sequence" aria-hidden={copy === 1 ? 'true' : undefined}>
                  {#each row as entry (entry.id)}
                    {@const displayed = touch.display(
                      entry.id,
                      resolveCatalogVariant(entry, exactEntries, $oreCycle),
                    )!}
                    <a
                      href={itemHref(displayed.id)}
                      aria-label={displayed.name}
                      tabindex={copy === 1 ? -1 : 0}
                      data-family={entry.id}
                      data-item={displayed.id}
                      data-sheet={displayed.icon?.url}
                      use:touch.action={{
                        key: entry.id,
                        entry: displayed,
                        activate: (item) => activate(entry, item),
                        hold: (item) => activate(entry, item, true),
                        clearHover: () => tooltip.clear(),
                      }}
                      onpointerenter={(event) => {
                        tooltipFamily = entry;
                        tooltip.pointer(event, displayed);
                      }}
                      onpointermove={(event) => tooltip.pointer(event, displayed)}
                      onpointerleave={() => tooltip.clear()}
                      onfocus={(event) => {
                        tooltipFamily = entry;
                        tooltip.focus(event, displayed);
                      }}
                      onblur={() => tooltip.clear()}
                      onclick={(event) => {
                        event.preventDefault();
                        activate(entry, displayed);
                      }}
                    >
                      <ItemIcon entry={displayed} size={64} bare />
                    </a>
                  {/each}
                </div>
              {/each}
            </div>
          </div>
        {/each}
      {/if}
    </section>
  {/if}
  <nav class="groups" aria-label="Glossary">
    <a href={assetBase + GLOSSARY}>Glossary</a>
    {#each TOPIC_GROUPS as group (group)}<a href={assetBase + listPath(group)}
        >{groupLabel(group)}</a
      >{/each}
  </nav>
  <AppFooter landing {openNews} />
</main>
{#if tooltipEntry}<FloatingCatalogTooltip entry={tooltipEntry} x={tooltip.x} y={tooltip.y} />{/if}
{#if picker}
  <VariantPicker
    group={picker.group}
    entries={exactEntries}
    close={() => (picker = undefined)}
    select={(id) => {
      const actions = picker?.actions;
      picker = undefined;
      const entry = exactEntries.get(id);
      if (actions && entry) openItemActions(entry, navigate);
      else navigate(id, 'recipes');
    }}
  />
{/if}

<style>
  .landing {
    display: flex;
    flex: 1;
    flex-direction: column;
    overflow: auto;
    font-family: var(--font-sans);
    background: transparent;
  }
  .hero {
    text-align: center;
    padding: clamp(32px, 5vh, 64px) 24px 0;
    margin: auto auto 0;
    max-width: 850px;
  }
  h1 {
    font-family: Minecraft, monospace;
    text-shadow: none;
    font-size: clamp(28px, 4.2vw, 52px);
    letter-spacing: 0;
    line-height: 1.2;
    margin: 20px 0;
    font-weight: 700;
  }
  h1 span {
    color: var(--cyan-86);
  }
  .intro {
    max-width: 630px;
    margin: auto;
    color: var(--neutral-74);
    font-size: clamp(15px, 2vw, 18px);
    line-height: 1.55;
  }
  .intro p {
    margin: 0 0 var(--space-3);
    /* No single word on the last line. */
    text-wrap: pretty;
  }
  .game {
    color: var(--color-text-strong);
  }
  .count {
    color: var(--cyan-86);
  }
  .count-placeholder {
    display: inline-block;
    height: 1em;
    vertical-align: -0.12em;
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
  .actions {
    display: flex;
    justify-content: center;
    flex-wrap: wrap;
    gap: 12px;
    margin: 28px 0 20px;
  }
  .actions :global(a) {
    padding: 14px 22px;
  }
  /* Too narrow for one row: a column of equally wide buttons. */
  @media (max-width: 800px) {
    .actions {
      display: grid;
      width: max-content;
      max-width: 100%;
      margin-inline: auto;
    }
  }
  .landing-load {
    width: min(440px, calc(100% - 48px));
    margin: 2px auto 0;
  }
  .landing-load.complete {
    visibility: hidden;
  }
  .landing-load p {
    margin: 0 0 8px;
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
    line-height: 1.5;
    text-align: center;
  }
  .showcase {
    overflow: hidden;
    flex-shrink: 0;
    padding: 2px 0 20px;
    mask-image: linear-gradient(90deg, transparent, black 8%, black 92%, transparent);
  }
  .groups {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    column-gap: var(--space-4);
    padding: 0 var(--space-4);
    font-size: var(--text-sm);
  }
  .groups a {
    display: inline-flex;
    align-items: center;
    min-height: 40px;
    color: var(--color-text-muted);
    text-decoration-color: var(--color-border-strong);
    text-underline-offset: 3px;
  }
  .groups a:hover {
    color: var(--color-text-strong);
  }
  .row {
    width: 100%;
    overflow: hidden;
    padding: 4px 0;
  }
  .showcase-placeholder {
    height: 72px;
    background: linear-gradient(
        90deg,
        transparent 11px,
        var(--neutral-74-a14) 11px 55px,
        transparent 55px
      )
      left center / 86px 44px repeat-x;
  }
  .showcase-placeholder:nth-child(even) {
    background-position: 43px center;
  }
  .track {
    display: flex;
    width: max-content;
    animation: drift 75s linear infinite;
  }
  .reverse .track {
    animation-direction: reverse;
    animation-duration: 85s;
  }
  .row:hover .track,
  .row:focus-within .track,
  .row:global(.touch-inspecting) .track {
    animation-play-state: paused;
  }
  .sequence {
    min-width: 100vw;
    justify-content: space-around;
    display: flex;
    gap: 22px;
    padding-right: 22px;
    min-height: 64px;
  }
  .sequence a {
    display: block;
  }
  .sequence a:hover {
    filter: brightness(1.2);
  }
  .sequence a:focus-visible {
    outline-offset: -2px;
  }
  @keyframes drift {
    to {
      transform: translateX(-50%);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .count-placeholder,
    .track {
      animation: none;
    }
  }
</style>
