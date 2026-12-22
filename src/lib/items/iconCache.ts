import { fetchVerified } from '../dataset/datasetAssets';
import { recordDatasetAsset } from '../dataset/storage';

export interface IconSheet {
  id?: string;
  url: string;
  sha256?: string;
  bytes?: number;
  encoding?: 'gzip' | 'identity';
  datasetId?: string;
}

const loads = new Map<string, Promise<string>>();
/** Sheets that are downloaded and decoded, so an icon can be drawn in the same frame. */
const ready = new Map<string, string>();

/** Sheets are immutable, so their hash identifies them in every dataset. */
export function iconSheetKey(sheet: IconSheet): string {
  return sheet.sha256 ?? sheet.url;
}

export function readyIconSheet(sheet: IconSheet): string | undefined {
  return ready.get(iconSheetKey(sheet));
}

async function resolveSheet(sheet: IconSheet): Promise<string> {
  const { sha256, bytes, encoding } = sheet;
  if (!sha256 || bytes === undefined || !encoding) return sheet.url;
  try {
    const content = await fetchVerified(
      { id: sheet.id ?? `icon-${sha256}`, url: sheet.url, bytes, sha256, encoding },
      sheet.url,
    );
    if (sheet.datasetId)
      void recordDatasetAsset(sheet.datasetId, sha256, bytes).catch((error) =>
        console.warn('Unable to record cached icon sheet', error),
      );
    return URL.createObjectURL(new Blob([Uint8Array.from(content).buffer], { type: 'image/webp' }));
  } catch (error) {
    // A release host without CORS must not blank the catalog; the browser
    // can still render the immutable image URL directly in that case.
    console.warn('Unable to verify icon sheet; using its direct URL', error);
    return sheet.url;
  }
}

/** Every icon of a sheet shares one download and one decode. */
export function loadIconSheet(sheet: IconSheet): Promise<string> {
  const key = iconSheetKey(sheet);
  let pending = loads.get(key);
  if (!pending) {
    pending = (async () => {
      const url = await resolveSheet(sheet);
      const image = new Image();
      image.src = url;
      await image.decode();
      return url;
    })();
    loads.set(key, pending);
    void pending.then(
      (url) => {
        if (loads.get(key) === pending) ready.set(key, url);
      },
      () => {
        if (loads.get(key) === pending) loads.delete(key);
      },
    );
  }
  return pending;
}

/**
 * Release the sheets a replacement dataset does not use. Sheets both datasets
 * share stay decoded, so switching versions does not load them again.
 */
export function clearIconSheetCache(retainHashes: ReadonlySet<string> = new Set()): void {
  for (const [key, pending] of loads) {
    if (retainHashes.has(key)) continue;
    void pending.then((url) => URL.revokeObjectURL(url)).catch(() => {});
    loads.delete(key);
    ready.delete(key);
  }
}
