import { blockColors, colorScoreDigits } from './blockColors';
import type { CatalogSearchDocument } from './catalogSearch';
import type { CatalogBrowseEntry, CatalogEntry } from '../types';

interface BlockColorData {
  sheets: Record<string, string>;
  profiles: string;
}
let loading: Promise<BlockColorData> | undefined;

/** The largest file of the app. Only a search by color and a pinned tooltip need it. */
function loadBlockColors(): Promise<BlockColorData> {
  loading ??= import('../generated/block-colors.json').then(({ default: data }) => data);
  // A failed download must not disable colors until the next reload.
  loading.catch(() => (loading = undefined));
  return loading;
}

function scoresOf(entry: CatalogEntry, { sheets, profiles }: BlockColorData): string | undefined {
  // Minecraft 1.7.10 reserves registry IDs below 4096 for blocks and their item forms.
  if (entry.kind !== 'item' || entry.numericId === undefined || entry.numericId >= 4096) return;
  const icon = entry.icon;
  if (!icon?.sha256) return;
  const scores = sheets[icon.sha256];
  if (!scores) return;
  const offset = icon.index * 3;
  const code = [...scores.slice(offset, offset + 3)].reduce(
    (value, digit) => value * 64 + colorScoreDigits.indexOf(digit),
    0,
  );
  const profileOffset = code * blockColors.length;
  return profiles.slice(profileOffset, profileOffset + blockColors.length);
}

export async function blockColorScores(entry: CatalogEntry): Promise<string | undefined> {
  return scoresOf(entry, await loadBlockColors());
}

/** Prepares search documents for a query with `needsColors`. */
export async function addColorScores(
  documents: readonly CatalogSearchDocument[],
  entryById: ReadonlyMap<string, CatalogBrowseEntry>,
  exactEntryById: ReadonlyMap<string, CatalogEntry>,
): Promise<void> {
  const data = await loadBlockColors();
  for (const document of documents) {
    const variants = (entryById.get(document.id)?.variantIds ?? [])
      .map((id) => exactEntryById.get(id))
      .filter((entry) => entry !== undefined);
    document.members.forEach((member, index) => {
      const variant = variants[index];
      member.colorScores = variant && scoresOf(variant, data);
    });
  }
}
