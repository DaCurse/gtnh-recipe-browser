import { describe, expect, it } from 'vitest';
import { measureVersions } from '../src/lib/dataset/versionSizes';

const pack = (assets: Record<string, number>) =>
  Object.entries(assets).map(([sha256, bytes]) => ({ sha256, bytes }));
const record = (datasetId: string, assetHashes: string[]) => ({
  datasetId,
  status: 'complete' as const,
  assetHashes,
});
const published = new Map([
  ['new', pack({ common: 100, onlyNew: 3 })],
  ['old', pack({ common: 100, both: 10, onlyOld: 7 })],
  ['older', pack({ common: 100, both: 10, onlyOlder: 5 })],
]);
const own = (sizes: ReturnType<typeof measureVersions>) =>
  Object.fromEntries(Object.entries(sizes.versions).map(([id, size]) => [id, size.ownBytes]));

describe('version sizes', () => {
  it('keeps the size of each version whatever is on the device', () => {
    const empty = measureVersions(published, [], new Map());
    const one = measureVersions(
      published,
      [record('new', ['common', 'onlyNew'])],
      new Map([
        ['common', 100],
        ['onlyNew', 3],
      ]),
    );
    expect(own(empty)).toEqual({ new: 3, old: 7, older: 5 });
    expect(own(one)).toEqual(own(empty));
    expect(one.storedSharedBytes).toBe(100);
    expect(one.versions.old).toMatchObject({ storedOwnBytes: 0, missingSharedBytes: 10 });
    expect(empty.versions.old!.missingSharedBytes).toBe(110);
  });

  it('knows which shared data goes away with a version', () => {
    const stored = new Map([
      ['common', 100],
      ['onlyNew', 3],
      ['both', 10],
      ['onlyOld', 7],
      ['unknown', 2],
    ]);
    const newest = record('new', ['common', 'onlyNew']);
    const old = record('old', ['common', 'both', 'onlyOld']);
    const both = measureVersions(published, [newest, old], stored);
    expect(both.versions.new!.freedSharedBytes).toBe(0);
    expect(both.versions.old!.freedSharedBytes).toBe(10);
    expect(both.otherBytes).toBe(2);
    expect(measureVersions(published, [old], stored).versions.old!.freedSharedBytes).toBe(110);
  });

  it('measures an offline copy that differs from the published version', () => {
    const { versions } = measureVersions(
      published,
      [record('new', ['formerPack'])],
      new Map([['formerPack', 140]]),
    );
    expect(versions.new).toMatchObject({ ownBytes: 140, storedOwnBytes: 140 });
  });
});
