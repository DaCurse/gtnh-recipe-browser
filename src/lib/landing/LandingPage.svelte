<script lang="ts">
  import ItemIcon from '../items/ItemIcon.svelte';
  import FloatingCatalogTooltip from '../tooltips/FloatingCatalogTooltip.svelte';
  import { CatalogTooltipHover } from '../tooltips/catalogTooltipHover.svelte';
  import AppFooter from '../shell/AppFooter.svelte';
  import FeatureLink from '../shell/FeatureLink.svelte';
  import VariantPicker from '../catalog/VariantPicker.svelte';
  import { resolveCatalogVariant } from '../catalog/catalogVariants';
  import { landingShowcase } from './landingShowcase';
  import { ItemTouch, openItemActions } from '../items/itemTouch.svelte';
  import { oreCycle } from '../items/oreCycle';
  import type { CatalogBrowseEntry, CatalogEntry, RecipeView } from '../types';
  let {
    assetBase = import.meta.env.BASE_URL,
    exactEntries,
    families,
    loading = false,
    progress = 0,
    itemsUrl,
    finderHref,
    questHref,
    finderDiscovered,
    questsDiscovered,
    openQuests,
    openItems,
    openFinder,
    navigate,
  }: {
    assetBase?: string;
    exactEntries: ReadonlyMap<string, CatalogEntry>;
    families: CatalogBrowseEntry[];
    itemsUrl: string;
    finderHref: string;
    loading?: boolean;
    progress?: number;
    questHref: string;
    finderDiscovered: boolean;
    questsDiscovered: boolean;
    openQuests: () => void;
    openItems: () => void;
    openFinder: () => void;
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

<main class="landing">
  <section class="hero" aria-labelledby="landing-title">
    <h1 id="landing-title"><span>GTNH</span> Recipe Browser</h1>
    <p class="intro">
      Your pocket NEI for GregTech: New Horizons. Browse items and machine recipes, find recipes by
      their ingredients, follow a production chain, or explore the questbook.
    </p>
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
        undiscovered={!finderDiscovered}
        onclick={openFinder}
      />
      <FeatureLink
        label="Questbook Browser"
        icon={`${assetBase}assets/navigation/quests.png`}
        href={questHref}
        undiscovered={!questsDiscovered}
        onclick={openQuests}
      />
    </div>
    <p class="details">GTNH 2.9.2 &amp; earlier versions · Offline browsing · JSON data exports</p>
  </section>
  <div class="landing-load" class:complete={!loading} aria-hidden={!loading}>
    <div class="loading-caption">
      <span role="status">Loading item catalogue</span>
      {#if loadingPercent > 0}
        <data value={loadingPercent} aria-hidden="true">{loadingPercent}%</data>
      {:else}
        <span aria-hidden="true">Starting…</span>
      {/if}
    </div>
    <div
      class="landing-load-bar"
      role="progressbar"
      aria-label="Item catalogue loading"
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={loadingPercent > 0 ? loadingPercent : undefined}
    >
      <span
        class:indeterminate={loadingPercent === 0}
        style:width={loadingPercent > 0 ? `${loadingPercent}%` : '28%'}
      ></span>
    </div>
    <p>You can open the catalogue while this finishes.</p>
  </div>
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
  <AppFooter landing />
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
    line-height: 1.7;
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
    border: 1px solid var(--sand-49);
    border-radius: var(--radius-md);
    text-decoration: none;
    color: var(--neutral-93);
    font-weight: 650;
    font-size: var(--text-base);
    background: var(--color-surface);
  }
  .actions :global(a:hover) {
    filter: brightness(1.12);
  }
  .details {
    font-size: var(--text-md);
    color: var(--neutral-74);
    line-height: 1.6;
  }
  .landing-load {
    width: min(440px, calc(100% - 48px));
    margin: 2px auto 0;
    color: var(--neutral-63);
    font-size: var(--text-sm);
    line-height: 1.5;
  }
  .landing-load.complete {
    visibility: hidden;
  }
  .loading-caption {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 2px;
  }
  .landing-load-bar {
    height: 3px;
    overflow: hidden;
    border-radius: var(--radius-sm);
    background: var(--neutral-74-a11);
  }
  .landing-load-bar > span {
    display: block;
    height: 100%;
    background: var(--gold-69);
    transition: width 0.2s ease;
  }
  .landing-load-bar > .indeterminate {
    animation: load-drift 1.8s ease-in-out infinite;
  }
  .landing-load p {
    margin: 6px 0 0;
    text-align: center;
    color: var(--neutral-59);
  }
  @keyframes load-drift {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(360%);
    }
  }
  .showcase {
    overflow: hidden;
    flex-shrink: 0;
    padding: 2px 0 20px;
    mask-image: linear-gradient(90deg, transparent, black 8%, black 92%, transparent);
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
    border-radius: var(--radius-md);
  }
  .sequence a:hover {
    filter: brightness(1.2);
  }
  .sequence a:focus-visible {
    outline: 2px solid var(--gold-78);
  }
  @keyframes drift {
    to {
      transform: translateX(-50%);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .track,
    .landing-load-bar > .indeterminate {
      animation: none;
    }
    .landing-load-bar > span {
      transition: none;
    }
  }
</style>
