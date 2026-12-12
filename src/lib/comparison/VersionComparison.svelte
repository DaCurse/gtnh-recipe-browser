<script lang="ts" generics="Entry">
  import { onDestroy, type Snippet } from 'svelte';
  import { trackEvent } from '../analytics';
  import IconSkeleton from '../items/IconSkeleton.svelte';
  import TooltipSkeleton from '../tooltips/TooltipSkeleton.svelte';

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

  let dialog: HTMLDialogElement;
  let trigger: HTMLButtonElement;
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
    if (!comparisonTrigger || pending || !dialog?.open) return;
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
    if (dialog.open) return;
    const request = (session = new AbortController());
    progress = undefined;
    dialog.showModal();
    trackEvent('version_comparison_opened', { subject, from_version: current.label });
    void read(current.id, request, (result) => (baseline = result));
    void list(request);
  }

  function abort() {
    comparisonTrigger = undefined;
    session?.abort();
    targetRequest?.abort();
  }

  function closed() {
    abort();
    trigger.focus({ preventScroll: true });
  }

  onDestroy(abort);
</script>

<button
  bind:this={trigger}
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
    <p>This {subject} is unavailable in this version.</p>
  {:else}
    <p role="status">Could not load this {subject}.</p>
    <button class="mc-button" onclick={retry}>Retry</button>
  {/if}
{/snippet}

<dialog bind:this={dialog} aria-label="Compare versions" onclose={closed}>
  <header>
    <h2>Compare versions</h2>
    <button class="mc-button close" aria-label="Close comparison" onclick={() => dialog.close()}
      >×</button
    >
  </header>
  <div class="version-control">
    {#if versionState === 'error'}
      <p role="status">Could not load versions.</p>
      <button class="mc-button" onclick={() => session && void list(session)}>Retry</button>
    {:else if versionState === 'ready' && versions.length}
      <label>
        <span>Compare with</span>
        <select
          value={selectedId}
          onchange={(event) => choose(event.currentTarget.value, 'selected')}
        >
          {#each versions as version (version.id)}
            <option value={version.id}>{version.label}</option>
          {/each}
        </select>
      </label>
    {:else if versionState === 'ready'}
      <p>No other versions are available.</p>
    {/if}
  </div>
  {#if pending}
    <div class="comparison-loading" aria-busy="true">
      <div aria-hidden="true">
        <IconSkeleton size={64} />
        <TooltipSkeleton />
      </div>
      <div class="progress">
        <span>Loading comparison</span>
        {#if progress !== undefined}<data value={progress} aria-hidden="true">{progress}%</data
          >{/if}
        <progress aria-label="Loading comparison" max="100" value={progress}></progress>
      </div>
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
</dialog>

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
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--neutral-74);
    font: 0.8rem var(--font-sans);
    cursor: pointer;
  }
  .compare:is(:hover, :focus-visible) {
    background: var(--white-a05);
    color: var(--neutral-92);
  }
  .compare:focus-visible {
    outline: 2px solid var(--gold-80);
    outline-offset: -2px;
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
  dialog {
    width: min(60rem, calc(100% - 24px));
    max-height: calc(100dvh - 24px);
    padding: 0;
    color: var(--neutral-92);
    background: var(--color-surface-sunken);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    overscroll-behavior: contain;
  }
  dialog::backdrop {
    background: var(--black-a67);
  }
  header {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 14px;
    border-bottom: 1px solid var(--color-border);
    background: var(--color-surface-sunken);
  }
  h2,
  h3 {
    margin: 0;
    font:
      1.05rem/1.4 Minecraft,
      sans-serif;
  }
  small {
    color: var(--neutral-74);
    font: 0.8rem var(--font-sans);
  }
  .close {
    min-width: 44px;
    min-height: 44px;
    font-size: 1.25rem;
  }
  .version-control {
    padding: 4px 12px;
    border-bottom: 1px solid var(--color-border);
  }
  .version-control:empty {
    display: none;
  }
  .comparison-loading {
    width: min(30rem, 100%);
    margin: 0 auto;
    padding: 12px 16px 20px;
  }
  .progress {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 6px;
    margin-top: 14px;
    color: var(--neutral-78);
    font-size: 0.85rem;
  }
  progress {
    flex: 0 0 100%;
    height: 6px;
    accent-color: var(--gold-80);
  }
  .panels {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  section {
    min-width: 0;
    padding: 12px;
    overflow-wrap: anywhere;
  }
  section + section {
    border-left: 1px solid var(--color-border);
  }
  h3,
  label {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    min-height: 44px;
  }
  select {
    max-width: 100%;
    min-height: 36px;
    padding: 4px 7px;
    border: 1px solid var(--neutral-45);
    color: inherit;
    background: var(--neutral-27);
    font-size: 1rem;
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
      border-top: 1px solid var(--color-border);
    }
  }
</style>
