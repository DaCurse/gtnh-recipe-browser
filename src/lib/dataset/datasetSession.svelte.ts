import { trackEvent } from '../analytics';
import { clearIconSheetCache } from '../items/iconCache';
import { appAddress } from '../topics/topicPage';
import { DatasetRepository } from './dataset';
import type { DatasetManifest } from './datasetSchema';
import { UnpublishedVersionError } from './datasetVersions';
import { datasetLoadStage, errorDetails, loadFailure, mayBeConnection } from './loadDiagnostics';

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
  /** How much the dataset holds, also known before the dataset itself. */
  totals = $state.raw<DatasetManifest['totals']>();
  error = $state('');
  /** Set when loading failed because the address names a version that isn't published. */
  unpublished = $state.raw<UnpublishedVersionError>();
  progress = $state(0);
  stage = $state('Starting');
  /** Whether the last load failed, probably because of the connection. */
  private disconnected = false;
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

  /** Try again without being asked, if the connection may be what the last load failed for. */
  reconnect(): void {
    if (this.status === 'error' && this.disconnected) void this.retry();
  }

  /** Open the first dataset, then follow a rollout or new data unless the visitor chose a version. */
  async start(stopped: () => boolean): Promise<void> {
    const requested = appAddress().searchParams.get('version') ?? undefined;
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
      if (decision.rolloutEpoch !== undefined)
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
    this.repository = null;
    this.status = 'loading';
    this.version = gtnhVersion;
    this.totals = undefined;
    this.error = '';
    this.disconnected = false;
    this.unpublished = undefined;
    this.progress = 0;
    this.stage = 'Starting';
    try {
      const loaded = await DatasetRepository.load(
        datasetId ?? appAddress().searchParams.get('version') ?? undefined,
        ({ percent, stage, gtnhVersion: known, totals }) => {
          if (superseded()) return;
          if (known) this.version = known;
          if (totals) this.totals = totals;
          this.progress = percent;
          this.stage = stage;
        },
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
      trackEvent('dataset_load_failed', {
        duration_ms: elapsed(),
        ...loadFailure(error),
        stage: datasetLoadStage(this.stage),
        progress: this.progress,
        online: navigator.onLine !== false,
      });
      console.error('Unable to load the GTNH dataset', error);
      this.error = errorDetails(error);
      this.disconnected = mayBeConnection(error, navigator.onLine !== false);
      this.unpublished = error instanceof UnpublishedVersionError ? error : undefined;
      this.status = 'error';
      return false;
    }
    await this.callbacks.loaded();
    return true;
  }
}
