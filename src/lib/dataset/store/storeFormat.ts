/**
 * The files of the shared dataset store. Every version has one data file and
 * adds icon sheets with its new pictures. Files are never changed once published.
 */

import type { DatasetManifest } from '../datasetSchema';

export const STORE_VERSION = 1;
/** Goods per part of item details. Goods are numbered by ID, so related items share a part. */
export const DETAILS_PER_PART = 640;
/** Width and height of every icon sheet. */
export const SHEET_PIXELS = 1024;

export interface StoreFile {
  /** Relative to the version description. */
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

/** Icons are numbered in the order of the sheets, row by row. */
export interface StoreSheet {
  first: number;
  count: number;
  bytes: number;
  sha256: string;
}

/** Everything a visitor needs to find the data and icons of one version. */
export interface StoreVersion {
  storeVersion: typeof STORE_VERSION;
  /** Describes the logical shards. Their records are in the part named by `logicalId`. */
  manifest: DatasetManifest;
  /** Names of the versions whose numbers and icons this one continues, in build order, itself last. */
  line: string[];
  files: StoreFile[];
  parts: StorePart[];
  iconSize: number;
  /** The sheets this version uses, by icon number. */
  sheets: StoreSheet[];
}

type Row = Record<string, unknown> & { id: string };

/** Records with `icon` as an icon number and `tooltipId` as the tooltip itself. */
export interface StartPart {
  goods: Row[];
  metadata: Record<string, unknown>[];
}

export interface DetailsPart {
  goods: Row[];
  goodsTooltips: Row[];
}

/** What the recipe chain search needs of a recipe, in the order of the recipe shards. */
export interface ChainsPart {
  groups: Array<{ id: string; members: string[] }>;
  shards: Array<Array<{ inputs: string[]; outputs: string[]; tools: string[] }>>;
}

/** The recipes that give something only now and then. Versions without it count every output fully. */
export interface ChancesPart {
  /** `record` is the place in the shard, and `chances` follows the outputs in `ChainsPart`. */
  shards: Array<Array<{ record: number; chances: number[] }>>;
}
export const CHANCES_PART = 'chances';

/** The recipes that multiply an ingredient. Versions without it count that as getting it back. */
export interface GainsPart {
  /** Each recipe is the place of its shard and its own place there. Both can be the same one. */
  gains: Array<{
    item: string;
    first: [shard: number, record: number];
    last: [shard: number, record: number];
  }>;
}
export const GAINS_PART = 'gains';

/** The recipes that NEI lists as recycling. Versions without it leave that to a guess. */
export interface RecyclingPart {
  /** For each shard, runs of such recipes: how many others come before a run, and its length. */
  shards: Array<Array<{ skip: number; count: number }>>;
}
export const RECYCLING_PART = 'recycling';

/** The voltage tier of every recipe. Versions without it only know how late each machine comes. */
export interface VoltagesPart {
  /** For each shard, runs of recipes with one tier: 0 for LV and for recipes without power. */
  shards: Array<Array<{ tier: number; count: number }>>;
}
export const VOLTAGES_PART = 'voltages';

/** What decides the order of the item list: registry IDs, and the item types with metadata. */
export interface CatalogOrder {
  registryIds: Array<[key: string, id: number]>;
  subtypes?: string[];
  /** Which registry IDs of items are blocks, as ranges with both ends. */
  blocks?: Array<[from: number, to: number]>;
}

/** An item that moves in the game, and how far apart its captures usually are. */
export interface MovingItem {
  id: string;
  limit: number;
}

/** Only the store builder reads it. */
export const MOVING_PART = 'moving';

export const sheetPath = (sheet: Pick<StoreSheet, 'sha256'>) => `icons/${sheet.sha256}.webp`;

/** The sheet of an icon and its place there. */
export function findIcon(
  { sheets }: Pick<StoreVersion, 'sheets'>,
  icon: number,
): { sheet: StoreSheet; index: number } {
  let low = 0;
  let high = sheets.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (sheets[middle]!.first <= icon) low = middle;
    else high = middle - 1;
  }
  const sheet = sheets[low];
  const index = sheet ? icon - sheet.first : -1;
  if (!sheet || index < 0 || index >= sheet.count) throw new Error(`Unknown icon ${icon}`);
  return { sheet, index };
}
