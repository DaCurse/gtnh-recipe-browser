import { DatasetRepository } from './dataset';
import { assertUsableCatalog } from './datasetSession.svelte';
import { errorDetails } from './loadDiagnostics';
import { formatBytes } from '../ui/formatBytes';
import { hasRevisionUpdate, reconcileDatasetVersions, unseenGtnhVersion } from './datasetVersions';
import { missingBytes, storageShortfall } from './offline';
import {
  estimateStorage,
  cachedAssetSizes,
  calculateDatasetStorageReport,
  listDatasets,
  removeDataset,
  requestPersistentStorage,
} from './storage';
import type {
  DatasetState,
  DatasetStorageReport,
  DatasetVersion,
  ManagedDataset,
  OfflineInstallProgress,
} from '../types';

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
  storageReport = $state<DatasetStorageReport>({
    logicalBytes: 0,
    referencedBytes: 0,
    sharedSavingsBytes: 0,
    untrackedBytes: 0,
    sharedAssets: 0,
    untrackedAssets: 0,
    byDataset: {},
  });
  /** What is left to download of each version, once known. */
  downloadBytes = $state<Record<string, number>>({});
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
      this.applyStorageReport(records, assetSizes);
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
    this.applyStorageReport(records, assetSizes);
  }

  private applyStorageReport(records: DatasetState[], assetSizes: ReadonlyMap<string, number>) {
    this.storageReport = calculateDatasetStorageReport(records, assetSizes);
    if (this.open) this.measureDownloads(assetSizes);
  }

  private measureDownloads(assetSizes: ReadonlyMap<string, number>) {
    for (const version of this.availableDatasets) void this.measureDownload(version, assetSizes);
  }

  private async measureDownload(
    version: DatasetVersion,
    assetSizes: ReadonlyMap<string, number>,
  ): Promise<number> {
    try {
      const bytes = missingBytes(await DatasetRepository.offlineAssets(version), assetSizes);
      this.downloadBytes[version.datasetId] = bytes;
      return bytes;
    } catch (error) {
      delete this.downloadBytes[version.datasetId];
      console.warn(`Unable to measure the download of ${version.gtnhVersion}`, error);
      return 0;
    }
  }

  /** What removing a complete download frees, or what downloading the version adds. */
  sizeOf({ version, state }: ManagedDataset): { frees: number } | { adds: number } | undefined {
    const frees = this.storageReport.byDataset[version.datasetId]?.exclusiveBytes;
    if (state?.status === 'complete') return frees === undefined ? undefined : { frees };
    const adds = this.downloadBytes[version.datasetId];
    return adds === undefined ? undefined : { adds };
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
      this.applyStorageReport(records, assetSizes);
    } catch (error) {
      console.warn('Unable to refresh available GTNH datasets', error);
      this.datasetRecords = await listDatasets();
    }
  }

  async install(version: DatasetVersion) {
    if (this.installingDatasetId) return;
    this.error = '';
    this.installProgress = undefined;
    this.installingDatasetId = version.datasetId;
    const controller = new AbortController();
    this.installController = controller;
    try {
      const announcedBytes = await this.measureDownload(version, await cachedAssetSizes());
      const repository = this.callbacks.getRepository();
      const installer =
        repository?.datasetId === version.datasetId
          ? repository
          : await DatasetRepository.load(version.datasetId);
      controller.signal.throwIfAborted();
      const remainingBytes = await installer.uncachedOfflineBytes();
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
      await installer.installOffline((progress) => {
        if (this.installingDatasetId === version.datasetId)
          this.installProgress = {
            ...progress,
            loadedBytes: openedBytes + progress.loadedBytes,
            totalBytes: openedBytes + progress.totalBytes,
          };
      }, controller.signal);
      if (repository?.datasetId === version.datasetId) await installer.activate();
      await this.refresh();
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        this.error = errorDetails(error);
      }
      await this.refreshRecords();
    } finally {
      if (this.installingDatasetId === version.datasetId) {
        this.installingDatasetId = '';
        this.installController = null;
      }
    }
  }

  /** Replaces an offline copy in the old format. Both have the same ID, so the old one goes first. */
  async updateDownload(version: DatasetVersion) {
    if (this.installingDatasetId) return;
    this.error = '';
    this.installProgress = undefined;
    this.installingDatasetId = version.datasetId;
    const controller = new AbortController();
    this.installController = controller;
    try {
      await DatasetRepository.checkAvailable(version);
      if (controller.signal.aborted) return;
      await removeDataset(version.datasetId);
      await this.refreshRecords();
      if (
        this.callbacks.getRepository()?.datasetId === version.datasetId &&
        !(await this.callbacks.loadDataset(version, true))
      )
        return;
      if (controller.signal.aborted) return;
    } catch (error) {
      this.error = errorDetails(error);
      return;
    } finally {
      this.installingDatasetId = '';
      this.installController = null;
    }
    await this.install(version);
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
      if (await this.callbacks.loadDataset(version, true)) await this.refresh();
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
    const usage = this.storageReport.byDataset[state.datasetId];
    const sharedNote = usage?.sharedBytes
      ? ` The other ${formatBytes(usage.sharedBytes)} stays, because other versions use it.`
      : '';
    if (
      !confirm(
        `Remove the ${state.gtnhVersion} download? ` +
          `This frees ${formatBytes(usage?.exclusiveBytes ?? 0)}.${sharedNote}${currentNote}`,
      )
    )
      return;
    this.error = '';
    try {
      await removeDataset(state.datasetId);
      await this.refresh();
    } catch (error) {
      this.error = errorDetails(error);
    }
  }
}
