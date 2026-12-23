/** The files of a shared store. */

/** Goods per part of item details. Goods are numbered by ID, so related items share a part. */
export const DETAILS_PER_PART = 640;
export const ICONS_PER_PACK = 64;

export interface StoreFile {
  name: string;
  bytes: number;
}

/** One separately readable byte range of a file. */
export interface StorePart {
  /** Empty for a part that is only a prefix of others. */
  key: string;
  file: number;
  offset: number;
  /** Compressed bytes. */
  length: number;
  /** Bytes after decompression. */
  size: number;
  /** SHA-256 of the compressed bytes. */
  sha256: string;
  /** Position in `parts` of the older part that this one was compressed against. */
  prefix?: number;
}

/** Everything a visitor needs to find the parts of one version. */
export interface StoreVersion {
  storeVersion: 1;
  version: string;
  datasetId: string;
  /** Versions whose goods numbers and icons this one continues, oldest first, itself last. */
  line: string[];
  files: StoreFile[];
  parts: StorePart[];
  iconSize: number;
  /** For each version in `line`: its icon file, first icon number and icon count. */
  icons: Array<{ file: number; first: number; count: number }>;
}

/** Records with `icon` as an icon number and `tooltipId` as the tooltip itself. */
export interface StartPart {
  goods: Array<Record<string, unknown> & { id: string }>;
  metadata: Record<string, unknown>[];
  manifest: Record<string, unknown>;
}

export interface DetailsPart {
  goods: Array<Record<string, unknown> & { id: string }>;
  goodsTooltips: Array<{ id: string }>;
}

export interface IconPackEntry {
  length: number;
  sha256: string;
}
