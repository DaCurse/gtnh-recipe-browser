import { DatasetRepository } from './dataset';
import { assertUsableCatalog } from './datasetSession.svelte';
import { errorDetails, loadFailure } from './loadDiagnostics';
import { trackEvent } from '../analytics';
import { formatBytes } from '../ui/formatBytes';
import {
  hasRevisionUpdate,
  isLegacyDatasetState,
  isOutdatedDatasetState,
  reconcileDatasetVersions,
  unseenGtnhVersion,
} from './datasetVersions';
import { missingBytes, storageShortfall } from './offline';
import { confirmRenewal, savedRenewal, settleRenewal, type Renewal } from './renewal';
import {
  estimateStorage,
  cachedAssetSizes,
  listDatasets,
  removeDataset,
  requestPersistentStorage,
} from './storage';
import { measureVersions, type VersionSizes } from './versionSizes';
import type { DatasetAsset } from './datasetSchema';
import type {
  DatasetState,
  DatasetVersion,
  ManagedDataset,
  OfflineInstallProgress,
} from '../types';

/** Old downloads that are being replaced, if any. */
export type RenewalNotice = NonNullable<Renewal['notice']> & {
  /** What the new downloads take, or what they still load if the format is the same. */
  newBytes: number;
};

interface DatasetManagerCallbacks {
  getRepository: () => DatasetRepository | null;
  /** Load through the app-level startup state, preserving the current item. */
  loadDataset: (version: DatasetVersion, preserveSelection: boolean) => Promise<boolean>;
}

const SEEN_VERSION_KEY = 'gtnh-version-seen';

function readSeenVersion(): string | undefined {
  try {
    return localStorage.getItem(SEEN_VERSION_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export class DatasetManagerState {
  open = $state(false);
  availableDatasets = $state<DatasetVersion[]>([]);
  datasetRecords = $state<DatasetState[]>([]);
  loading = $state(false);
  error = $state('');
  installingDatasetId = $state('');
  switchingDatasetId = $state('');
  installProgress = $state<OfflineInstallProgress>();
  storageUsage = $state<number>();
  sizes = $state.raw<VersionSizes>();
  renewalNotice = $state.raw<RenewalNotice>();
  /** Datasets whose old download is still to be replaced. */
  renewingDatasetIds = $state<string[]>([]);
  private renewing = false;
  /** The notice that this page has shown, as it is saved. */
  private shownNotice = '';
  /** Versions whose replacement failed since the page was opened. */
  private readonly failedRenewals = new Set<string>();
  private seenVersion = $state(readSeenVersion());
  private installController: AbortController | null = null;

  constructor(private readonly callbacks: DatasetManagerCallbacks) {}

  get datasets(): ManagedDataset[] {
    return reconcileDatasetVersions(this.availableDatasets, this.datasetRecords);
  }

  get activeDataset(): DatasetState | undefined {
    return this.datasetRecords.find((state) => state.active);
  }

  hasRevisionUpdate(datasetId?: string): boolean {
    return hasRevisionUpdate(this.availableDatasets, this.datasetRecords, datasetId);
  }

  /** A GTNH version released since the version window was last opened. */
  get newVersion(): string | undefined {
    return unseenGtnhVersion(this.availableDatasets, this.seenVersion);
  }

  private acknowledgeVersions() {
    if (!this.newVersion) return;
    this.seenVersion = this.newVersion;
    try {
      localStorage.setItem(SEEN_VERSION_KEY, this.seenVersion);
    } catch {
      /* Storage is optional. */
    }
  }

  show() {
    trackEvent('versions_opened', { new_version: this.newVersion !== undefined });
    this.open = true;
    this.acknowledgeVersions();
    void this.refresh();
  }

  async refresh() {
    this.loading = true;
    this.error = '';
    try {
      const [versions, records, storage, assetSizes] = await Promise.all([
        DatasetRepository.availableVersions(),
        listDatasets(),
        estimateStorage(),
        cachedAssetSizes(),
      ]);
      this.availableDatasets = versions;
      if (this.open) this.acknowledgeVersions();
      this.datasetRecords = records;
      this.storageUsage = storage.usage;
      if (this.open) void this.measureSizes(assetSizes);
    } catch (error) {
      this.error = errorDetails(error);
      this.datasetRecords = await listDatasets();
    } finally {
      this.loading = false;
    }
  }

  async refreshRecords() {
    const [records, assetSizes] = await Promise.all([listDatasets(), cachedAssetSizes()]);
    this.datasetRecords = records;
    if (this.open) void this.measureSizes(assetSizes);
  }

  private async measureSizes(assetSizes: ReadonlyMap<string, number>) {
    const records = this.datasetRecords;
    const published = new Map<string, readonly DatasetAsset[]>();
    await Promise.all(
      this.availableDatasets.map(async (version) => {
        try {
          published.set(version.datasetId, await DatasetRepository.offlineAssets(version));
        } catch (error) {
          console.warn(`Unable to measure ${version.gtnhVersion}`, error);
        }
      }),
    );
    this.sizes = measureVersions(published, records, assetSizes);
  }

  /** What the running download loads: shared data first, then what only this version uses. */
  get downloadStages() {
    const size = this.sizes?.versions[this.installingDatasetId];
    if (!size || !this.installProgress) return [];
    const { loadedBytes } = this.installProgress;
    const sharedBytes = Math.min(loadedBytes, size.missingSharedBytes);
    return [
      {
        name: 'shared' as const,
        label: 'Shared',
        loadedBytes: sharedBytes,
        totalBytes: size.missingSharedBytes,
      },
      {
        name: 'own' as const,
        label: 'Not shared',
        loadedBytes: Math.min(size.ownBytes, size.storedOwnBytes + loadedBytes - sharedBytes),
        totalBytes: size.ownBytes,
      },
    ].filter((stage) => stage.totalBytes > 0);
  }

  /**
   * Deletes outdated data and downloads the versions that were available offline again.
   * Continues on the next visit if interrupted.
   */
  private async renewDownloads() {
    // A version that opened is proof that the new data can be reached.
    const open = this.callbacks.getRepository();
    if (this.renewing || !navigator.onLine || !open) return;
    this.renewing = true;
    try {
      const renewal = await savedRenewal();
      // A complete download in the current format stays until its replacement has opened.
      const old = this.datasetRecords.filter(
        (state) =>
          isLegacyDatasetState(state) ||
          (state.status !== 'complete' &&
            state.datasetId !== open.datasetId &&
            isOutdatedDatasetState(state, this.availableDatasets)),
      );
      for (const state of old) await removeDataset(state.datasetId);
      if (old.length) await this.refreshRecords();
      await this.callbacks
        .getRepository()
        ?.removeLeftovers(this.availableDatasets)
        .catch((error: unknown) => console.warn('Unable to delete unused data', error));
      const versions = (renewal?.pending ?? []).flatMap((gtnhVersion) =>
        this.availableDatasets.filter((version) => version.gtnhVersion === gtnhVersion),
      );
      this.renewingDatasetIds = versions.map(({ datasetId }) => datasetId);
      if (renewal?.notice) await this.showRenewalNotice(renewal.notice);
      // The visitor confirmed it in another tab.
      else if (renewal) this.renewalNotice = undefined;
      for (const version of versions) {
        if (!(await this.install(version, 'renewal'))) return;
        await settleRenewal(version.gtnhVersion);
        this.renewingDatasetIds = this.renewingDatasetIds.filter((id) => id !== version.datasetId);
      }
    } catch (error) {
      console.warn('Unable to replace old downloads', error);
    } finally {
      this.renewing = false;
      this.renewingDatasetIds = [];
    }
  }

  /** Once for each notice, as this runs whenever the page looks for new data. */
  private async showRenewalNotice(notice: NonNullable<Renewal['notice']>) {
    const saved = JSON.stringify(notice);
    if (saved === this.shownNotice) return;
    const published = this.availableDatasets.filter(({ gtnhVersion }) =>
      notice.versions.includes(gtnhVersion),
    );
    const assets = await Promise.all(
      published.map((version) => DatasetRepository.offlineAssets(version)),
    );
    const stored = notice.sameFormat ? await cachedAssetSizes() : new Map<string, number>();
    this.renewalNotice = {
      ...notice,
      versions: published.map(({ gtnhVersion }) => gtnhVersion),
      newBytes: missingBytes(assets.flat(), stored),
    };
    this.shownNotice = saved;
    trackEvent('renewal_notice_shown', {
      reason: notice.sameFormat ? 'new_data' : 'smaller_format',
      version_count: this.renewalNotice.versions.length,
      megabytes: Math.round(this.renewalNotice.newBytes / 1e6),
    });
  }

  async closeRenewalNotice() {
    try {
      await confirmRenewal();
    } finally {
      this.renewalNotice = undefined;
    }
  }

  async refreshAvailability() {
    try {
      const [versions, records, assetSizes] = await Promise.all([
        DatasetRepository.availableVersions(),
        listDatasets(),
        cachedAssetSizes(),
      ]);
      this.availableDatasets = versions;
      this.datasetRecords = records;
      if (this.open) void this.measureSizes(assetSizes);
      void this.renewDownloads();
    } catch (error) {
      console.warn('Unable to refresh available GTNH datasets', error);
      this.datasetRecords = await listDatasets();
    }
  }

  /** Whether the download is complete. */
  async install(version: DatasetVersion, trigger: 'user' | 'renewal' = 'user'): Promise<boolean> {
    if (this.installingDatasetId) return false;
    this.error = '';
    this.installProgress = undefined;
    this.installingDatasetId = version.datasetId;
    const controller = new AbortController();
    this.installController = controller;
    const startedAt = performance.now();
    let missing: number | undefined;
    const report = (outcome: 'complete' | 'cancelled' | 'failed', error?: unknown) => {
      // Replacements try again on their own, for as long as the page is open.
      if (outcome === 'failed' && trigger === 'renewal') {
        if (this.failedRenewals.has(version.datasetId)) return;
        this.failedRenewals.add(version.datasetId);
      }
      trackEvent('offline_download_finished', {
        dataset_version: version.gtnhVersion,
        trigger,
        outcome,
        duration_ms: Math.round(performance.now() - startedAt),
        ...(missing !== undefined && { megabytes: Math.round(missing / 1e6) }),
        ...(outcome === 'failed' && loadFailure(error)),
      });
    };
    try {
      await this.measureSizes(await cachedAssetSizes());
      const size = this.sizes?.versions[version.datasetId];
      const announcedBytes = size
        ? size.missingSharedBytes + size.ownBytes - size.storedOwnBytes
        : 0;
      const repository = this.callbacks.getRepository();
      const installer =
        repository?.datasetId === version.datasetId
          ? repository
          : await DatasetRepository.load(version.datasetId);
      controller.signal.throwIfAborted();
      const remainingBytes = await installer.uncachedOfflineBytes();
      missing = remainingBytes;
      const estimate = await estimateStorage();
      controller.signal.throwIfAborted();
      this.storageUsage = estimate.usage;
      const shortfall = storageShortfall(remainingBytes, estimate.usage, estimate.quota);
      if (shortfall !== undefined && shortfall > 0) {
        const availableBytes = Math.max(0, estimate.quota! - estimate.usage!);
        throw new Error(
          `Not enough browser storage. ${formatBytes(remainingBytes)} is still required, ` +
            `but only ${formatBytes(availableBytes)} is estimated available.`,
        );
      }
      await requestPersistentStorage();
      controller.signal.throwIfAborted();
      assertUsableCatalog(installer);
      // Opening the version has already downloaded a part of the announced size.
      const openedBytes = Math.max(0, announcedBytes - remainingBytes);
      await installer.installOffline(
        (progress) => {
          if (this.installingDatasetId === version.datasetId)
            this.installProgress = {
              ...progress,
              loadedBytes: openedBytes + progress.loadedBytes,
              totalBytes: openedBytes + progress.totalBytes,
            };
        },
        controller.signal,
        this.sizes?.shared,
      );
      if (this.callbacks.getRepository() === installer) await installer.activate();
      await this.refresh();
      report('complete');
      return true;
    } catch (error) {
      const cancelled = error instanceof DOMException && error.name === 'AbortError';
      if (!cancelled) this.error = errorDetails(error);
      report(cancelled ? 'cancelled' : 'failed', error);
      await this.refreshRecords();
      return false;
    } finally {
      if (this.installingDatasetId === version.datasetId) {
        this.installingDatasetId = '';
        this.installController = null;
      }
    }
  }

  cancelInstall() {
    this.installController?.abort();
  }

  async switchDataset(version: DatasetVersion) {
    const repository = this.callbacks.getRepository();
    if (this.switchingDatasetId || version.datasetId === repository?.datasetId) return;
    this.switchingDatasetId = version.datasetId;
    this.error = '';
    this.open = false;
    try {
      if (await this.callbacks.loadDataset(version, true)) {
        trackEvent('dataset_version_changed', {
          ...(repository && { previous_version: repository.gtnhVersion }),
          dataset_version: version.gtnhVersion,
        });
        await this.refresh();
      }
    } catch (error) {
      // The app-level loader normally owns this error. Keep a defensive
      // fallback here for integrations that reject from their callback.
      this.error = errorDetails(error);
    } finally {
      this.switchingDatasetId = '';
    }
  }

  async deleteDataset(state: DatasetState) {
    if (this.installingDatasetId === state.datasetId) return;
    const repository = this.callbacks.getRepository();
    const currentNote =
      repository?.datasetId === state.datasetId
        ? ' You can keep using the open version until you reload the page.'
        : '';
    const size = this.sizes?.versions[state.datasetId];
    const freed = formatBytes(size?.storedOwnBytes ?? state.storedBytes);
    const sharedNote = size?.freedSharedBytes
      ? ` and ${formatBytes(size.freedSharedBytes)} of shared data that no other version here uses`
      : '';
    if (
      !confirm(
        `Remove the ${state.gtnhVersion} download? ` +
          `This frees ${freed}${sharedNote}.${currentNote}`,
      )
    )
      return;
    this.error = '';
    try {
      await removeDataset(state.datasetId);
      trackEvent('offline_download_removed', { dataset_version: state.gtnhVersion });
      await settleRenewal(state.gtnhVersion);
      await this.refresh();
    } catch (error) {
      this.error = errorDetails(error);
    }
  }
}
