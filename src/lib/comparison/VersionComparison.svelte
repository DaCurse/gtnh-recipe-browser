<script lang="ts" generics="Entry">
  import { onDestroy, type Snippet } from 'svelte';
  import { trackEvent } from '../analytics';
  import IconSkeleton from '../items/IconSkeleton.svelte';
  import TooltipSkeleton from '../tooltips/TooltipSkeleton.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import ProgressBar from '../ui/ProgressBar.svelte';
  import Select from '../ui/Select.svelte';
  import Window from '../ui/Window.svelte';

  interface Version {
    id: string;
    label: string;
  }
  type Result = { status: 'loading' | 'error' | 'missing' } | { status: 'ready'; entry: Entry };
  type ComparisonTrigger = 'default' | 'selected' | 'retry';

  let {
    subject,
    iconOnly = false,
    current,
    loadVersions,
    loadEntry,
    preview,
  }: {
    subject: 'item' | 'quest';
    iconOnly?: boolean;
    current: Version;
    loadVersions: () => Promise<Version[]>;
    loadEntry: (
      id: string,
      signal: AbortSignal,
      report: (percent: number) => void,
    ) => Promise<Entry | undefined>;
    preview: Snippet<[Entry]>;
  } = $props();

  let opened = $state(false);
  let versions = $state.raw<Version[]>([]);
  let selectedId = $state('');
  let versionState = $state<'loading' | 'ready' | 'error'>('loading');
  let baseline = $state.raw<Result>({ status: 'loading' });
  let target = $state.raw<Result>({ status: 'loading' });
  let progress = $state<number>();
  const snapshots = new Map<string, Entry | undefined>();
  const pending = $derived(
    versionState === 'loading' ||
      baseline.status === 'loading' ||
      (versionState === 'ready' && Boolean(selectedId) && target.status === 'loading'),
  );
  let session: AbortController | undefined;
  let targetRequest: AbortController | undefined;
  let comparisonTrigger = $state<ComparisonTrigger>();

  $effect(() => {
    if (!comparisonTrigger || pending || !opened) return;
    const comparedVersion = versions.find((version) => version.id === selectedId);
    if (!comparedVersion) return;
    const outcome =
      baseline.status === 'error' || target.status === 'error'
        ? 'failed'
        : baseline.status === 'missing' || target.status === 'missing'
          ? 'unavailable'
          : 'loaded';
    trackEvent('version_comparison_finished', {
      subject,
      from_version: current.label,
      to_version: comparedVersion.label,
      trigger: comparisonTrigger,
      outcome,
    });
    comparisonTrigger = undefined;
  });

  async function read(
    id: string,
    request: AbortController,
    commit: (result: Result) => void,
    report?: (percent: number) => void,
  ) {
    commit({ status: 'loading' });
    try {
      const entry = snapshots.has(id)
        ? snapshots.get(id)
        : await loadEntry(id, request.signal, (percent) => {
            if (!request.signal.aborted) report?.(percent);
          });
      if (request.signal.aborted) return;
      snapshots.set(id, entry);
      commit(entry ? { status: 'ready', entry } : { status: 'missing' });
    } catch {
      if (!request.signal.aborted) commit({ status: 'error' });
    }
  }

  function choose(id: string, source: ComparisonTrigger) {
    selectedId = id;
    progress = undefined;
    targetRequest?.abort();
    comparisonTrigger = id ? source : undefined;
    if (!id) return;
    const request = (targetRequest = new AbortController());
    void read(
      id,
      request,
      (result) => (target = result),
      (percent) => {
        if (percent > 0) progress = Math.max(progress ?? 0, Math.min(99, percent));
      },
    );
  }

  async function list(request: AbortController) {
    versionState = 'loading';
    try {
      const available = (await loadVersions()).filter((version) => version.id !== current.id);
      if (request.signal.aborted) return;
      versions = available;
      versionState = 'ready';
      choose(
        available.find((version) => version.id === selectedId)?.id ?? available[0]?.id ?? '',
        'default',
      );
    } catch {
      if (!request.signal.aborted) versionState = 'error';
    }
  }

  function open() {
    if (opened) return;
    const request = (session = new AbortController());
    progress = undefined;
    opened = true;
    trackEvent('version_comparison_opened', { subject, from_version: current.label });
    void read(current.id, request, (result) => (baseline = result));
    void list(request);
  }

  function abort() {
    comparisonTrigger = undefined;
    session?.abort();
    targetRequest?.abort();
  }

  function close() {
    opened = false;
    abort();
  }

  onDestroy(abort);
</script>

<button
  class="compare"
  aria-label="Compare versions"
  aria-haspopup="dialog"
  title="Compare versions"
  onclick={open}
>
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3 11a9 9 0 1 1 2.6 7.4M3 5v6h6m3-4v5l3 2" />
  </svg>
  {#if !iconOnly}<span>Compare</span>{/if}
</button>

{#snippet panel(result: Result, retry: () => void)}
  {#if result.status === 'ready'}
    {@render preview(result.entry)}
  {:else if result.status === 'missing'}
    <EmptyState title="Not in this version" />
  {:else}
    <EmptyState
      error
      title={`This ${subject} didn’t load`}
      text="Check your connection and try again."
      {retry}
    />
  {/if}
{/snippet}

{#if opened}
  <Window name="version-comparison" title="Compare versions" width={960} padded={false} {close}>
    {#if versionState === 'error'}
      <EmptyState
        error
        title="Versions didn’t load"
        text="Check your connection and try again."
        retry={() => session && void list(session)}
      />
    {:else if versionState === 'ready' && versions.length}
      <div class="version-control">
        <span aria-hidden="true">Compare with</span>
        <Select
          label="Compare with"
          bind:value={() => selectedId, (id) => choose(id, 'selected')}
          options={versions.map((version) => ({ value: version.id, label: version.label }))}
        />
      </div>
    {:else if versionState === 'ready'}
      <p class="version-control">No other versions to compare with.</p>
    {/if}
    {#if pending}
      <div class="comparison-loading" aria-busy="true">
        <div aria-hidden="true">
          <IconSkeleton size={64} />
          <TooltipSkeleton />
        </div>
        <ProgressBar label="Loading comparison" value={progress} />
      </div>
    {:else}
      <div class="panels">
        <section aria-label={current.label}>
          <h3>{current.label} <small>Current</small></h3>
          {@render panel(baseline, () => {
            if (!session) return;
            if (selectedId) comparisonTrigger = 'retry';
            void read(current.id, session, (result) => (baseline = result));
          })}
        </section>
        {#if versionState === 'ready' && selectedId}
          <section aria-label="Comparison version">
            <h3>{versions.find((version) => version.id === selectedId)?.label}</h3>
            {@render panel(target, () => choose(selectedId, 'retry'))}
          </section>
        {/if}
      </div>
    {/if}
  </Window>
{/if}

<style>
  .compare {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    gap: 5px;
    min-width: 44px;
    min-height: 44px;
    padding: 4px 8px;
    border: 0;
    background: transparent;
    color: var(--color-text-muted);
    font: var(--text-md) var(--font-sans);
    cursor: pointer;
  }
  .compare:hover {
    color: var(--color-text);
  }
  svg {
    width: 19px;
    height: 19px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .version-control {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin: 0;
    padding: 10px 16px;
    border-bottom: 1px solid var(--color-border-subtle);
  }
  .comparison-loading {
    display: grid;
    gap: 16px;
    width: min(480px, 100%);
    margin: 0 auto;
    padding: 16px;
  }
  .panels {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  section {
    min-width: 0;
    padding: 12px 16px 16px;
    overflow-wrap: anywhere;
  }
  section + section {
    border-left: 1px solid var(--color-border-subtle);
  }
  h3 {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin: 0 0 10px;
    font: 400 16px/22px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
  small {
    color: var(--color-text-subtle);
    font: var(--text-sm) var(--font-sans);
    text-shadow: none;
  }
  @media (max-width: 800px) {
    .compare span {
      display: none;
    }
  }
  @media (max-width: 600px) {
    .panels {
      grid-template-columns: 1fr;
    }
    section + section {
      border-left: 0;
      border-top: 1px solid var(--color-border-subtle);
    }
  }
</style>
