import { blockColorPalette, colorScoreDigits } from '../src/lib/search/blockColors';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { SHEET_PIXELS, sheetPath } from '../src/lib/dataset/store/storeFormat';
import { readIconSheet } from './shared-store/packDataset';
import { storedVersions } from './shared-store/storeFiles';
import { readVersionsIndex } from './shared-store/versionsIndex';

function coordinates(r: number, g: number, b: number) {
  // Separate brightness from chroma so shadows don't dominate hue matching.
  const y = (r + 2 * g + b) / 4;
  return [y, r - b, g - (r + b) / 2];
}

const anchors = blockColorPalette.map((rgb) => coordinates(rgb >> 16, (rgb >> 8) & 255, rgb & 255));
const nearest = new Uint8Array(32768);
const runnerUp = new Uint8Array(nearest.length);
const runnerUpShare = new Uint8Array(nearest.length);
for (let key = 0; key < nearest.length; key++) {
  const pixel = coordinates((key >> 10) * 8 + 4, ((key >> 5) & 31) * 8 + 4, (key & 31) * 8 + 4);
  const ranked = anchors
    .map((anchor, index) => ({
      index,
      distance: Math.min(
        Math.hypot(...anchor.map((channel, i) => channel - pixel[i]!)),
        // Chromatic dyes also occur as muted materials. Keep their brightness and hue.
        Math.hypot(
          anchor[0]! - pixel[0]!,
          anchor[1]! * 0.4 - pixel[1]!,
          anchor[2]! * 0.4 - pixel[2]!,
        ) + 8,
      ),
    }))
    .sort((a, b) => a.distance - b.distance);
  const [best, next] = ranked;
  nearest[key] = best!.index;
  runnerUp[key] = next!.index;
  // A pixel near the boundary between two dyes lends part of its vote to both.
  const gap = next!.distance - best!.distance;
  runnerUpShare[key] = Math.round(128 * Math.max(0, 1 - gap / 32));
}

/**
 * The colors of every icon, for the color search. Only of public versions: the app loads
 * them as one file, so previews would cost every visitor.
 */
export async function buildBlockColors(root = process.cwd()) {
  const profiles = new Map<string, number>();
  const sheets: Record<string, string> = {};
  const { versions } = await readVersionsIndex(join(root, 'public'));
  const store = join(root, 'public/store');
  const stored = await storedVersions(store);
  for (const { datasetId } of versions.sort((a, b) => (a.datasetId < b.datasetId ? -1 : 1))) {
    const { version } = stored.find((entry) => entry.version.manifest.datasetId === datasetId)!;
    for (const sheet of version.sheets) {
      if (sheets[sheet.sha256]) continue;
      const icons = await readIconSheet(
        join(store, sheetPath(sheet)),
        SHEET_PIXELS / version.iconSize,
      );
      let result = '';
      for (const icon of icons.slice(0, sheet.count)) {
        const votes = new Uint32Array(16);
        for (const pixel of icon) {
          const [red, green, blue] = [pixel & 255, (pixel >>> 8) & 255, (pixel >>> 16) & 255];
          const alpha = pixel >>> 24;
          if (alpha < 128) continue;
          const key = ((red >> 3) << 10) | ((green >> 3) << 5) | (blue >> 3);
          // Rendered cube sides are darker than the material. Give brighter
          // visible faces more influence without dropping all shadow colors.
          const brightness = (red + 2 * green + blue) / 4;
          const weight = Math.round(alpha * (0.15 + (brightness / 255) ** 2));
          const share = runnerUpShare[key]!;
          votes[nearest[key]!]! += weight * (256 - share);
          votes[runnerUp[key]!]! += weight * share;
        }
        const total = votes.reduce((sum, vote) => sum + vote, 0);
        // Store each coverage score in a single hex digit.
        const profile = Array.from(votes, (vote) =>
          Math.round(total ? (vote / total) * 15 : 0).toString(16),
        ).join('');
        const code = profiles.get(profile) ?? profiles.size;
        profiles.set(profile, code);
        result +=
          colorScoreDigits[code >> 12]! +
          colorScoreDigits[(code >> 6) & 63]! +
          colorScoreDigits[code & 63]!;
      }
      sheets[sheet.sha256] = result;
    }
  }
  await writeFile(
    join(root, 'src/lib/generated/block-colors.json'),
    JSON.stringify(
      {
        profiles: [...profiles.keys()].join(''),
        sheets: Object.fromEntries(Object.entries(sheets).sort()),
      },
      null,
      2,
    ) + '\n',
  );
  console.log(`Indexed ${Object.keys(sheets).length} sprite sheets`);
}
