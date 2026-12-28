import { describe, expect, it } from 'vitest';
import {
  classifyDatasetLoadError,
  datasetLoadErrorName,
  datasetLoadStage,
  errorDetail,
  mayBeConnection,
} from '../src/lib/dataset/loadDiagnostics';

describe('dataset load diagnostics', () => {
  it.each([
    [new TypeError('Failed to fetch'), 'network'],
    [new TypeError('Load failed'), 'network'],
    [new TypeError('Error in body stream'), 'network'],
    [new TypeError('Error in input stream'), 'network'],
    // The bootstrap worker sends the message and name; the page rebuilds a plain Error.
    [Object.assign(new Error('Failed to fetch'), { name: 'TypeError' }), 'network'],
    [Object.assign(new Error('quota'), { name: 'QuotaExceededError' }), 'storage'],
    [new Error('Unable to download page-1: HTTP 404'), 'http'],
    [new DOMException('Operation was cancelled', 'AbortError'), 'aborted'],
    [new DOMException('signal timed out', 'TimeoutError'), 'timeout'],
    [new DOMException('quota', 'QuotaExceededError'), 'storage'],
    [new Error('IndexedDB is unavailable'), 'storage'],
    [new Error('Not enough browser storage. 90 MB is still required'), 'storage'],
    [new Error('page-7: integrity check failed'), 'integrity'],
    [new Error('page-7: size mismatch'), 'integrity'],
    [new Error('No published GTNH datasets are available'), 'unavailable'],
    [new Error('Manifest contains an invalid physical record page'), 'invalid_data'],
    [new Error('something else'), 'other'],
    ['plain string', 'other'],
  ] as const)('classifies %s as %s', (error, expected) => {
    expect(classifyDatasetLoadError(error)).toBe(expected);
  });

  it('reports offline before inspecting the error', () => {
    expect(classifyDatasetLoadError(new TypeError('Failed to fetch'), false)).toBe('offline');
  });

  it('tells failures that a better connection can end', () => {
    // Safari words some of them in the language of the device.
    expect(mayBeConnection(new TypeError('Die Verbindung wurde unterbrochen.'))).toBe(true);
    expect(mayBeConnection(new Error('anything'), false)).toBe(true);
    expect(mayBeConnection(new Error('page-7: integrity check failed'))).toBe(false);
    expect(mayBeConnection(new DOMException('quota', 'QuotaExceededError'))).toBe(false);
  });

  it('reports error names without messages', () => {
    expect(datasetLoadErrorName(new TypeError('https://secret.example/asset failed'))).toBe(
      'TypeError',
    );
    expect(datasetLoadErrorName(42)).toBe('number');
  });

  it('leaves addresses, items and hashes out of messages', () => {
    const hash = 'a1b2c3d4'.repeat(8);
    expect(
      errorDetail(new Error(`Unable to download https://example.com/a?b=c of ${hash}:  HTTP 404`)),
    ).toBe('Unable to download <url> of <hash>: HTTP 404');
    for (const id of ['i:minecraft:stone:0', 'f:water', 'o:ingotIron', 'g:12'])
      expect(errorDetail(new Error(`Missing details of ${id}`))).toBe('Missing details of <id>');
    expect(errorDetail(new Error('This browser has no WebGL 2: Disabled'))).toBe(
      'This browser has no WebGL 2: Disabled',
    );
    expect(errorDetail('x '.repeat(500)).length).toBeLessThanOrEqual(200);
  });

  it('drops page counts from stages in any number format', () => {
    expect(datasetLoadStage('Loading items, part 1,234 of 2,000')).toBe(
      'Loading items, part # of #',
    );
    expect(datasetLoadStage('Loading items, part 1\u202f234 of 2\u00a0000')).toBe(
      'Loading items, part # of #',
    );
    expect(datasetLoadStage('Loading items, part \u0661\u066c\u0662 of \u0663')).toBe(
      'Loading items, part # of #',
    );
  });
});
