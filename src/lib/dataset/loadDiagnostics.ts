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
  // Chrome "Failed to fetch", Safari "Load failed", Firefox "NetworkError…" / "Error in input stream".
  if (name === 'TypeError' && /fetch|network|load failed|(?:body|input) stream/i.test(message)) {
    return 'network';
  }
  if (/integrity check failed|size mismatch/i.test(message)) return 'integrity';
  if (/no published gtnh datasets/i.test(message)) return 'unavailable';
  if (/invalid|mismatch|missing|unknown|truncated|unsupported|manifest/i.test(message)) {
    return 'invalid_data';
  }
  return 'other';
}

/**
 * Whether a load may have failed because of the connection, so that trying again later can help.
 * Browsers word a broken connection in many ways and languages, but always as a TypeError.
 */
export function mayBeConnection(error: unknown, online = true): boolean {
  return (
    datasetLoadErrorName(error) === 'TypeError' ||
    ['offline', 'network', 'timeout'].includes(classifyDatasetLoadError(error, online))
  );
}

/** What every event about a failed load says. */
export function loadFailure(error: unknown) {
  return {
    failure: classifyDatasetLoadError(error, navigator.onLine !== false),
    ...errorReport(error),
  };
}

/** What events say about any error. */
export function errorReport(error: unknown) {
  const detail = errorDetail(error);
  return { error_name: datasetLoadErrorName(error), ...(detail && { error_detail: detail }) };
}

const MAX_DETAIL_LENGTH = 200;

/** An error's message without addresses, items and hashes, which can tell what someone looked at. */
export function errorDetail(error: unknown): string {
  const message =
    error instanceof Error || error instanceof DOMException ? error.message : String(error);
  return message
    .replace(/\b[a-z][\w+.-]*:\/\/\S+/gi, '<url>')
    .replace(/\b(?:i|f|o|g|group|special):\S+/g, '<id>')
    .replace(/\b[0-9a-f]{8,}\b/gi, '<hash>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_DETAIL_LENGTH);
}

/** The constructor name only. */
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
