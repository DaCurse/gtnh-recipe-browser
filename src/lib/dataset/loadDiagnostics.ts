/** A coarse, identifier-free reason for a failed dataset load, safe to report in analytics. */
export type DatasetLoadFailure =
  | 'offline'
  | 'aborted'
  | 'timeout'
  | 'network'
  | 'http'
  | 'storage'
  | 'integrity'
  | 'unavailable'
  | 'invalid_data'
  | 'other';

const STORAGE_ERROR_NAMES = new Set([
  'QuotaExceededError',
  'InvalidStateError',
  'UnknownError',
  'VersionError',
  'DataCloneError',
  'DataError',
  'NotReadableError',
]);

export function classifyDatasetLoadError(error: unknown, online = true): DatasetLoadFailure {
  if (!online) return 'offline';
  const name = error instanceof Error || error instanceof DOMException ? error.name : '';
  const message = error instanceof Error || error instanceof DOMException ? error.message : '';
  if (name === 'AbortError') return 'aborted';
  if (name === 'TimeoutError') return 'timeout';
  if (STORAGE_ERROR_NAMES.has(name) || /indexeddb|quota|browser storage/i.test(message))
    return 'storage';
  if (/\bHTTP \d{3}\b/.test(message)) return 'http';
  // Chrome "Failed to fetch", Safari "Load failed", Firefox "NetworkError…" / "Error in body stream".
  if (name === 'TypeError' && /fetch|network|load failed|body stream/i.test(message)) {
    return 'network';
  }
  if (/integrity check failed|size mismatch/i.test(message)) return 'integrity';
  if (/no published gtnh datasets/i.test(message)) return 'unavailable';
  if (/invalid|mismatch|missing|unknown|truncated|unsupported|manifest/i.test(message)) {
    return 'invalid_data';
  }
  return 'other';
}

/** What every event about a failed load says. */
export function loadFailure(error: unknown) {
  return {
    failure: classifyDatasetLoadError(error, navigator.onLine !== false),
    error_name: datasetLoadErrorName(error),
  };
}

/** The constructor name only; messages can contain URLs and asset identifiers. */
export function datasetLoadErrorName(error: unknown): string {
  if (error instanceof Error || error instanceof DOMException) return error.name.slice(0, 40);
  return typeof error;
}

/** A progress stage without counts, so failures group by stage in any locale's number format. */
export function datasetLoadStage(stage: string): string {
  return stage.replace(/\p{Nd}+(?:[\s,.\u066b\u066c]\p{Nd}+)*/gu, '#').slice(0, 80);
}

/** What "Technical details" shows for an error. */
export function errorDetails(error: unknown): string {
  if (error instanceof Error) return error.stack || error.message;
  return String(error);
}
