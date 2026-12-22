import { trackEvent } from '../analytics';
import { clearIconSheetCache } from '../items/iconCache';
import { DatasetRepository } from './dataset';
import {
  classifyDatasetLoadError,
  datasetLoadErrorName,
  datasetLoadStage,
  errorDetails,
} from './loadDiagnostics';

interface DatasetSessionCallbacks {
  /**
   * Prepare what the app shows for a loaded dataset. The returned function applies it in
   * the same step as the dataset, and is not called when another load took over meanwhile.
   */
  prepare: (loaded: DatasetRepository, preserveSelection: boolean) => Promise<() => void>;
  loaded: () => Promise<void>;
}

export function assertUsableCatalog(loaded: DatasetRepository): void {
  if (!loaded.entries.some((entry) => entry.searchable !== false))
    throw new Error('The verified catalog does not contain any searchable items or fluids');
}

/** The dataset the app shows. Of overlapping loads, only the last one has an effect. */
export class DatasetSession {
  repository = $state.raw<DatasetRepository | null>(null);
  status = $state<'loading' | 'ready' | 'error'>('loading');
  /** The GTNH version, known before the dataset itself. */
  version = $state<string>();
  error = $state('');
  progress = $state(0);
  stage = $state('Starting');
  private latest: Promise<boolean> = Promise.resolve(false);
  private sequence = 0;
  private lastRequest: Parameters<DatasetSession['load']> = [];

  constructor(private readonly callbacks: DatasetSessionCallbacks) {}

  /** Without an ID it opens the dataset the address names, or else the preferred one. */
  load(datasetId?: string, preserveSelection = false, gtnhVersion?: string): Promise<boolean> {
    this.lastRequest = [datasetId, preserveSelection, gtnhVersion];
    this.latest = this.run(datasetId, preserveSelection, gtnhVersion);
    return this.latest;
  }

  retry(): Promise<boolean> {
    return this.load(...this.lastRequest);
  }

  /** Open the first dataset, then follow a rollout unless the visitor chose a version. */
  async start(stopped: () => boolean): Promise<void> {
    const requested = new URLSearchParams(location.search).get('version') ?? undefined;
    // Do not delay cached browsing while the current network policy arrives.
    const rollout = DatasetRepository.startupRollout(requested).catch(() => undefined);
    const first = this.load();
    // A failed start leaves the rollout for the next visit; a replaced one does not.
    if (!(await first) && this.latest === first) return;
    const decision = await rollout;
    const chosen = this.latest !== first;
    await this.latest;
    if (stopped() || !decision || !this.repository || this.status !== 'ready') return;
    if (chosen || decision.datasetId === this.repository.datasetId) {
      await this.repository.acknowledgeRollout(decision.rolloutEpoch);
      return;
    }
    // Startup loading preserves the item and falls back to the usable active
    // cache without acknowledging the epoch if the new bootstrap is unavailable.
    await this.load(undefined, true, decision.gtnhVersion);
  }

  private async run(
    datasetId: string | undefined,
    preserveSelection: boolean,
    gtnhVersion: string | undefined,
  ): Promise<boolean> {
    const sequence = ++this.sequence;
    const superseded = () => sequence !== this.sequence;
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    const previous = this.repository;
    this.repository = null;
    this.status = 'loading';
    this.version = gtnhVersion;
    this.error = '';
    this.progress = 0;
    this.stage = 'Starting';
    try {
      const loaded = await DatasetRepository.load(
        datasetId ?? new URLSearchParams(location.search).get('version') ?? undefined,
        ({ percent, stage, gtnhVersion: known }) => {
          if (superseded()) return;
          if (known) this.version = known;
          this.progress = percent;
          this.stage = stage;
        },
        previous ?? undefined,
        datasetId === undefined,
      );
      if (superseded()) return false;
      assertUsableCatalog(loaded);
      await loaded.activate();
      const apply = await this.callbacks.prepare(loaded, preserveSelection);
      if (superseded()) return false;
      this.repository = loaded;
      this.version = loaded.gtnhVersion;
      apply();
      this.status = 'ready';
      clearIconSheetCache(
        new Set(loaded.entries.flatMap((entry) => (entry.icon?.sha256 ? [entry.icon.sha256] : []))),
      );
      trackEvent('dataset_loaded', {
        dataset_version: loaded.gtnhVersion,
        duration_ms: elapsed(),
        cached_catalog: loaded.restoredFromPreparedCache,
      });
    } catch (error) {
      if (superseded()) return false;
      const online = navigator.onLine !== false;
      trackEvent('dataset_load_failed', {
        duration_ms: elapsed(),
        failure: classifyDatasetLoadError(error, online),
        error_name: datasetLoadErrorName(error),
        stage: datasetLoadStage(this.stage),
        progress: this.progress,
        online,
      });
      console.error('Unable to load the GTNH dataset', error);
      this.error = errorDetails(error);
      this.status = 'error';
      return false;
    }
    await this.callbacks.loaded();
    return true;
  }
}
