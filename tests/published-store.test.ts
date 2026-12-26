import { readFileSync, statSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decode } from '@msgpack/msgpack';
import { describe, expect, it } from 'vitest';
import { sheetPath } from '../src/lib/dataset/store/storeFormat';
import type { PackedSpecialShard } from '../src/lib/dataset/datasetSchema';
import { descriptorForStableId } from '../src/lib/dataset/entryShards';
import { specialShardRecords } from '../src/lib/dataset/packedSpecial';
import type { InfoMob } from '../src/lib/mobs/mobFormat';
import { QUEST_MOBS_PART, recordedMob, type QuestMobIndex } from '../src/lib/questbook/mobs';
import type { QuestLinksData } from '../src/lib/questbook/linksTypes';
import { taskMob } from '../src/lib/questbook/text';
import type { QuestPack, QuestVersions } from '../src/lib/questbook/types';
import { mobInfoId } from '../src/lib/special/specialData';
import blockColors from '../src/lib/generated/block-colors.json';
import { colorScoreDigits } from '../src/lib/search/blockColors';
import { openStore, storedVersions } from '../tools/shared-store/storeFiles';
import {
  readVersionsIndex,
  stagedVersions,
  withActivated,
} from '../tools/shared-store/versionsIndex';

const json = <T>(path: string) => JSON.parse(readFileSync(`public/${path}`, 'utf8')) as T;
const stored = await storedVersions('public/store');
const index = await readVersionsIndex('public');

describe('published dataset store', () => {
  it('lists versions as the store describes them', () => {
    for (const entry of index.versions) {
      const found = stored.find(({ version }) => version.manifest.datasetId === entry.datasetId)!;
      const [listed] = withActivated({ ...index, versions: [] }, found).versions;
      expect({ ...listed, publishedAt: entry.publishedAt }).toEqual(entry);
    }
  });

  it('counts every recipe of each version', () => {
    for (const { version, name } of stored) {
      const { recipeCounts, recipeShards } = version.manifest;
      const expected: Record<string, number> = {};
      for (const { recipeTypeId, recipeCount } of recipeShards)
        expected[recipeTypeId] = (expected[recipeTypeId] ?? 0) + recipeCount;
      const counted = Object.entries(recipeCounts!).map(([typeId, rows]) => [
        typeId,
        rows.reduce((total, [count]) => total + count, 0),
      ]);
      expect(Object.fromEntries(counted), name).toEqual(expected);
    }
  });

  it('knows the colors of every icon, for the color search', () => {
    const staged = stagedVersions(index, stored);
    const { sheets, profiles } = blockColors as {
      sheets: Record<string, string>;
      profiles: string;
    };
    for (const entry of stored.filter((candidate) => !staged.includes(candidate)))
      for (const { sha256, count } of entry.version.sheets)
        expect(sheets[sha256]?.length, `${entry.name} ${sha256}`).toBe(count * 3);
    const codes = new Set(Object.values(sheets).flatMap((codes) => codes.match(/.../g) ?? []));
    const highest = Math.max(
      ...[...codes].map((code) =>
        [...code].reduce((value, digit) => value * 64 + colorScoreDigits.indexOf(digit), 0),
      ),
    );
    expect(profiles).toHaveLength((highest + 1) * 16);
  });

  // Reads parts of every version, which takes a while when all suites run at once.
  it('shows every mob that quests ask for', { timeout: 30_000 }, async () => {
    const { versions } = json<QuestVersions>('quests/versions.json');
    for (const { version } of stored) {
      const { gtnhVersion, specialDataShards } = version.manifest;
      const shards = specialDataShards.filter((shard) => shard.specialViewTypeId === 'mob-info');
      const questbook = versions.find((entry) => entry.version === gtnhVersion);
      if (!shards.length || !questbook) continue;
      const pack = decode(gunzipSync(readFileSync(`public/quests/${questbook.url}`))) as QuestPack;
      const mobs = new Set(
        pack.quests.flatMap(({ tasks }) => tasks.flatMap((task) => taskMob(task)?.name ?? [])),
      );
      expect(mobs.size).toBeGreaterThan(80);
      const { reader, close } = openStore('public/store', version);
      // Tasks find their models by the exact name and NBT.
      const recorded = (await reader.part(QUEST_MOBS_PART)) as QuestMobIndex;
      const tasks = pack.quests.flatMap(({ tasks }) =>
        tasks.flatMap((task) => taskMob(task) ?? []),
      );
      expect(
        tasks.filter((task) => !recordedMob(recorded, task)),
        gtnhVersion,
      ).toEqual([]);
      const asked = new Set(
        [...mobs].flatMap(
          (mob) => descriptorForStableId(shards, 'mob-info', mobInfoId(mob))?.logicalId ?? [],
        ),
      );
      const parts = new Set(version.parts.map(({ key }) => key));
      const found = new Set<string>();
      for (const key of asked)
        for (const { id, payload } of specialShardRecords(
          (await reader.part(key)) as PackedSpecialShard,
        )) {
          const { figure, portraitPng } = payload as { figure?: InfoMob; portraitPng?: string };
          if (portraitPng ?? figure?.parts.every((part) => parts.has(part))) found.add(id);
        }
      await close();
      const missing = [...mobs].filter((mob) => !found.has(mobInfoId(mob)));
      // Mob Info has no page for this one.
      expect(missing, gtnhVersion).toEqual(['SpecialMobs.SpecialEnderman']);
    }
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
