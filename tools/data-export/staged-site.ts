import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, normalize } from 'node:path';
import type { Connect, Plugin } from 'vite';
import { storedVersions } from '../shared-store/storeFiles';
import { readVersionsIndex, stagedVersions, withActivated } from '../shared-store/versionsIndex';
import { nextRolloutEpoch } from './lib';

interface QuestIndex {
  versions: Array<{ version: string }>;
}
const QUEST_INDEXES = ['versions.json', 'links-versions.json'];

const readJson = async <T>(path: string): Promise<T> =>
  JSON.parse(await readFile(path, 'utf8')) as T;

/** The export command leaves the matching questbook next to its run. */
const questDirectory = (gtnhVersion: string): string =>
  join('.export-work/runs', gtnhVersion, 'questbook/quests');

async function questIndex(name: string, versions: readonly string[]): Promise<QuestIndex> {
  const index = await readJson<QuestIndex>(join('public/quests', name));
  for (const version of versions) {
    const path = join(questDirectory(version), name);
    if (!existsSync(path)) continue;
    const staged = (await readJson<QuestIndex>(path)).versions.filter(
      (entry) => entry.version === version,
    );
    index.versions = [...staged, ...index.versions.filter((entry) => entry.version !== version)];
  }
  return index;
}

/** The staged datasets, and the index as it will be once each of them is activated in turn. */
async function readStaged() {
  const published = await readVersionsIndex('public');
  const staged = stagedVersions(published, await storedVersions('public/store'));
  return {
    datasetIds: staged.map(({ version }) => version.manifest.datasetId),
    releases: staged.map(({ version }) => version.manifest.gtnhVersion),
    index: staged.reduce(
      (current, stored) =>
        withActivated(
          current,
          stored,
          nextRolloutEpoch(current, stored.version.manifest.gtnhVersion),
        ),
      published,
    ),
  };
}

/**
 * Serves the site as if every staged dataset were already public. An export
 * replaces staged files while this runs, so each request for an index reads
 * them again.
 */
export async function stagedSite(): Promise<{ plugin: Plugin; datasetIds: string[] }> {
  let current = await readStaged();
  const indexes = new Map<string, () => Promise<unknown>>([
    ['/versions-v8.json', async () => current.index],
    ...QUEST_INDEXES.map((name): [string, () => Promise<unknown>] => [
      `/quests/${name}`,
      () => questIndex(name, current.releases),
    ]),
  ]);

  const serve: Connect.NextHandleFunction = (request, response, next) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    const index = indexes.get(path);
    if (index) {
      void (async () => {
        current = await readStaged();
        const json = JSON.stringify(await index());
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('Cache-Control', 'no-store');
        response.end(json);
      })().catch(next);
      return;
    }
    const quest = /^\/quests\/([0-9a-f]+(?:\.links)?\.mpk)$/.exec(path)?.[1];
    const file = current.releases
      .map((version) => normalize(join(questDirectory(version), quest ?? '')))
      .find((candidate) => quest && existsSync(candidate));
    if (file) readFile(file).then((bytes) => response.end(bytes), next);
    else next();
  };
  return {
    datasetIds: current.datasetIds,
    plugin: {
      name: 'staged-datasets',
      configureServer: ({ middlewares }) => void middlewares.use(serve),
      configurePreviewServer: ({ middlewares }) => void middlewares.use(serve),
    },
  };
}
