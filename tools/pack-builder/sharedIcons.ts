import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

/** Every sheet is this wide and high, whatever the size of its icons. */
const SHEET_PIXELS = 1024;
const ATLAS_COLUMNS = 256;
const RGBA_CHANNELS = 4;
/** Sheets encoded at the same time; each one is compressed on its own thread. */
const ENCODING_BATCH = 8;

/** Exports draw icons at 64px. Datasets built before that keep their 32px sheets. */
export type IconSpriteSize = 32 | 64;

interface SheetGeometry {
  spriteSize: IconSpriteSize;
  columns: 32 | 16;
  capacity: number;
}

const SHEET_GEOMETRY: Record<IconSpriteSize, SheetGeometry> = {
  32: { spriteSize: 32, columns: 32, capacity: 1024 },
  64: { spriteSize: 64, columns: 16, capacity: 256 },
};

/** The atlas has a fixed number of icons per row, so its width tells their size. */
export function atlasSpriteSize(atlasWidth: number): IconSpriteSize {
  const size = atlasWidth / ATLAS_COLUMNS;
  if (size !== 32 && size !== 64)
    throw new Error(`Expected an atlas of 32px or 64px icons, got one ${atlasWidth}px wide`);
  return size;
}

/** One catalog owner and the numeric cell in the upstream atlas. */
export interface SharedIconOwner {
  id: string;
  iconId: number;
}

/** A catalog reference to a frozen encoded sheet cell. */
interface SharedIconSlot {
  /** The full SHA-256 of the encoded sheet, not an owner or page ordinal. */
  sheetId: string;
  index: number;
  /** The full SHA-256 of canonical RGBA pixels in this cell. */
  spriteHash: string;
}

/** `iconCount` used cells, followed by transparent ones. Its `id` is the hash of the file. */
interface SharedIconSheetAsset {
  id: string;
  url: string;
  bytes: number;
  sha256: string;
  encoding: 'identity';
  mediaType: 'image/webp';
  kind: 'iconSheet';
  iconCount: number;
  columns: 32 | 16;
  rows: 32 | 16;
  spriteSize: IconSpriteSize;
}

export interface SharedIconBuildOptions {
  atlasPath: string;
  owners: readonly SharedIconOwner[];
  /** The sheets go to `assets/sha256/` in it. */
  outputDirectory: string;
  /** URL prefix of the sheets; defaults to `.`. */
  baseUrl?: string;
}

export interface SharedIconBuildResult {
  assets: SharedIconSheetAsset[];
  /** Every requested owner maps to a content-stable sheet hash and index. */
  slots: Map<string, SharedIconSlot>;
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Canonicalize an RGBA sprite before hashing it. RGB in fully transparent
 * pixels is not visually observable and some lossless WebP paths normalize it;
 * zeroing it makes content identity match the verifier's visible-pixel rule.
 */
export function canonicalSharedIconPixels(pixels: Uint8Array): Buffer {
  const size = Math.sqrt(pixels.byteLength / RGBA_CHANNELS);
  if (size !== 32 && size !== 64) {
    throw new Error(`Shared icon sprite has ${pixels.byteLength} bytes; expected 32px or 64px`);
  }
  const result = Buffer.from(pixels);
  for (let offset = 0; offset < result.length; offset += RGBA_CHANNELS) {
    if (result[offset + 3] === 0) {
      result[offset] = 0;
      result[offset + 1] = 0;
      result[offset + 2] = 0;
    }
  }
  return result;
}

/** SHA-256 of the canonical RGBA bytes stored in a sprite cell. */
export function sharedIconPixelHash(pixels: Uint8Array): string {
  return sha256(canonicalSharedIconPixels(pixels));
}

/** Cut one icon out of an atlas or a sheet. */
function extractSprite(
  raw: Uint8Array,
  columns: number,
  spriteSize: IconSpriteSize,
  index: number,
): Buffer {
  const rowBytes = spriteSize * RGBA_CHANNELS;
  const stride = columns * rowBytes;
  const start = Math.floor(index / columns) * spriteSize * stride + (index % columns) * rowBytes;
  const result = Buffer.alloc(spriteSize * rowBytes);
  for (let row = 0; row < spriteSize; row++) {
    const source = start + row * stride;
    result.set(raw.subarray(source, source + rowBytes), row * rowBytes);
  }
  return canonicalSharedIconPixels(result);
}

async function encodeSpritePage(
  sprites: readonly Buffer[],
  { spriteSize, columns }: SheetGeometry,
): Promise<Buffer> {
  const rowBytes = spriteSize * RGBA_CHANNELS;
  const stride = columns * rowBytes;
  const page = Buffer.alloc(stride * SHEET_PIXELS);
  sprites.forEach((pixels, index) => {
    const start = Math.floor(index / columns) * spriteSize * stride + (index % columns) * rowBytes;
    for (let row = 0; row < spriteSize; row++)
      pixels.copy(page, start + row * stride, row * rowBytes, (row + 1) * rowBytes);
  });
  return sharp(page, {
    raw: { width: SHEET_PIXELS, height: SHEET_PIXELS, channels: RGBA_CHANNELS },
  })
    .webp({ lossless: true, effort: 6 })
    .toBuffer();
}

function ownerMap(owners: readonly SharedIconOwner[]): Map<string, SharedIconOwner> {
  const result = new Map<string, SharedIconOwner>();
  for (const owner of owners) {
    if (typeof owner.id !== 'string' || owner.id.length === 0) {
      throw new Error('Shared icon owner ID must not be empty');
    }
    if (!Number.isInteger(owner.iconId) || owner.iconId < 0) {
      throw new Error(
        `Shared icon owner ${owner.id} has an invalid atlas icon ID ${String(owner.iconId)}`,
      );
    }
    const existing = result.get(owner.id);
    if (existing && existing.iconId !== owner.iconId) {
      throw new Error(`Shared icon owner ${owner.id} has conflicting atlas icon IDs`);
    }
    result.set(owner.id, owner);
  }
  return result;
}

/** Packs every different picture once, in the order of the atlas, on content-addressed sheets. */
export async function buildSharedIcons({
  atlasPath,
  owners: requested,
  outputDirectory,
  baseUrl = '.',
}: SharedIconBuildOptions): Promise<SharedIconBuildResult> {
  const owners = ownerMap(requested);
  if (owners.size === 0) return { assets: [], slots: new Map() };

  // A 64px atlas has more pixels than sharp accepts by default.
  const { data: atlas, info: atlasInfo } = await sharp(atlasPath, { limitInputPixels: false })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const geometry = SHEET_GEOMETRY[atlasSpriteSize(atlasInfo.width)];
  const { spriteSize, columns, capacity } = geometry;
  // GTNH 2.9.3 has more icon owners than V8 accepts as call arguments.
  let maxIconId = -Infinity;
  for (const owner of owners.values()) maxIconId = Math.max(maxIconId, owner.iconId);
  const requiredHeight = (Math.floor(maxIconId / ATLAS_COLUMNS) + 1) * spriteSize;
  if (atlasInfo.height < requiredHeight)
    throw new Error(`Atlas height ${atlasInfo.height} cannot contain icon ${maxIconId}`);

  // The atlas alone fills gigabytes, so icons are cut out again when needed.
  const firstIconIdByHash = new Map<string, number>();
  const hashByOwner = new Map<string, string>();
  const hashByIconId = new Map<number, string>();
  for (const owner of [...owners.values()].sort((left, right) => left.id.localeCompare(right.id))) {
    let hash = hashByIconId.get(owner.iconId);
    if (!hash) {
      hash = sharedIconPixelHash(extractSprite(atlas, ATLAS_COLUMNS, spriteSize, owner.iconId));
      hashByIconId.set(owner.iconId, hash);
      if (!firstIconIdByHash.has(hash)) firstIconIdByHash.set(hash, owner.iconId);
    }
    hashByOwner.set(owner.id, hash);
  }
  const pixelsOf = (hash: string) =>
    extractSprite(atlas, ATLAS_COLUMNS, spriteSize, firstIconIdByHash.get(hash)!);

  const directory = join(outputDirectory, 'assets', 'sha256');
  await mkdir(directory, { recursive: true });
  const hashes = [...firstIconIdByHash.keys()].sort(
    (left, right) =>
      firstIconIdByHash.get(left)! - firstIconIdByHash.get(right)! || left.localeCompare(right),
  );
  const pages: string[][] = [];
  for (let offset = 0; offset < hashes.length; offset += capacity)
    pages.push(hashes.slice(offset, offset + capacity));
  const assets: SharedIconSheetAsset[] = [];
  const places = new Map<string, { sheetId: string; index: number }>();
  for (let first = 0; first < pages.length; first += ENCODING_BATCH) {
    const batch = pages.slice(first, first + ENCODING_BATCH);
    const encoded = await Promise.all(
      batch.map((page) => encodeSpritePage(page.map(pixelsOf), geometry)),
    );
    for (const [position, bytes] of encoded.entries()) {
      const page = batch[position]!;
      const sheetId = sha256(bytes);
      await writeFile(join(directory, sheetId), bytes);
      page.forEach((hash, index) => places.set(hash, { sheetId, index }));
      assets.push({
        id: sheetId,
        url: `${baseUrl.replace(/\/+$/, '') || '.'}/assets/sha256/${sheetId}`,
        bytes: bytes.byteLength,
        sha256: sheetId,
        encoding: 'identity',
        mediaType: 'image/webp',
        kind: 'iconSheet',
        iconCount: page.length,
        columns,
        rows: columns,
        spriteSize,
      });
    }
  }
  return {
    assets,
    slots: new Map(
      [...hashByOwner].map(([ownerId, spriteHash]) => [
        ownerId,
        { ...places.get(spriteHash)!, spriteHash },
      ]),
    ),
  };
}
