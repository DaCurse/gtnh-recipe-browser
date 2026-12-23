import { readFileSync, statSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decode } from '@msgpack/msgpack';
import { describe, expect, it } from 'vitest';
import { sheetPath } from '../src/lib/dataset/store/storeFormat';
import type { QuestLinksData } from '../src/lib/questbook/linksTypes';
import type { VersionsIndex } from '../tools/data-export/lib';
import { storedVersions } from '../tools/shared-store/storeFiles';
import { storeIndex } from '../tools/shared-store/versionsIndex';

const json = <T>(path: string) => JSON.parse(readFileSync(`public/${path}`, 'utf8')) as T;
const stored = await storedVersions('public/store');

describe('published dataset store', () => {
  it('lists the same versions as the format 7 index', () => {
    const index = json<VersionsIndex>('versions-v7.json');
    expect(json('versions-v8.json')).toEqual(storeIndex(index, stored));
  });

  it('has every file that its versions need', () => {
    for (const { version } of stored) {
      for (const { name, bytes } of version.files)
        expect(statSync(`public/store/${name}`).size, name).toBe(bytes);
      for (const sheet of version.sheets)
        expect(statSync(`public/store/${sheetPath(sheet)}`).size, sheetPath(sheet)).toBe(
          sheet.bytes,
        );
    }
  });

  it('has the icons of the quests in the version they belong to', () => {
    const { versions } = json<{
      versions: Array<{ recipeDatasetId: string; root: { url: string } }>;
    }>('quests/links-versions.json');
    for (const { recipeDatasetId, root } of versions) {
      const { version } = stored.find(
        (entry) => entry.version.manifest.datasetId === recipeDatasetId,
      )!;
      const sheets = new Set(version.sheets.map((sheet) => `./store/${sheetPath(sheet)}`));
      const { items } = decode(
        gunzipSync(readFileSync(`public/quests/${root.url}`)),
      ) as QuestLinksData;
      expect(items.filter(({ icon }) => icon && !sheets.has(icon.url))).toEqual([]);
    }
  });
});
