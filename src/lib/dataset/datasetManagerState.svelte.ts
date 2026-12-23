import { DatasetRepository } from './dataset';
import { assertUsableCatalog } from './datasetSession.svelte';
import { errorDetails } from './loadDiagnostics';
import { formatBytes } from '../ui/formatBytes';
import { hasRevisionUpdate, reconcileDatasetVersions, unseenGtnhVersion } from './datasetVersions';
import { storageShortfall } from './offline';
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
      await this.refresh();
    } catch (error) {
      this.error = errorDetails(error);
    }
  }
}
