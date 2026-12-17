import { describe, expect, it } from 'vitest';
import { buildCatalogSearchDocument } from '../src/lib/search/catalogSearch';
import {
  allowedTypos,
  buildTypoIndex,
  correctWord,
  prefixDistance,
  typoTolerantMatches,
} from '../src/lib/search/typoTolerance';

const names = [
  'Electric Blast Furnace',
  'Bricked Blast Furnace',
  'Red Steel Ingot',
  'Steel Ingot',
  'Steam Turbine',
  'Basic Circuit',
  'Good Circuit',
  'Pollution Detector Cover',
  'Kevlar Plate',
  'Concrete Bucket',
  'Bonsai Pot',
];
const documents = names.map((name, index) =>
  buildCatalogSearchDocument({
    id: `i:${index}`,
    name,
    mod: 'test',
    members: [{ id: `i:${index}`, name, mod: 'test' }],
  }),
);
const index = buildTypoIndex(documents);
const found = (text: string) => typoTolerantMatches(documents, text, index);

describe('typo tolerance', () => {
  it('scales the allowed typos with word length', () => {
    expect(allowedTypos('abc')).toBe(0);
    expect(allowedTypos('abcd')).toBe(1);
    expect(allowedTypos('abcdefgh')).toBe(2);
  });

  it('measures distance to the closest prefix and counts a swap once', () => {
    expect(prefixDistance('furnance', 'furnace', 2)).toEqual({ distance: 1, whole: true });
    expect(prefixDistance('cirucit', 'circuit', 2)).toEqual({ distance: 1, whole: true });
    expect(prefixDistance('detec', 'detector', 1)).toEqual({ distance: 0, whole: false });
    expect(prefixDistance('zzzz', 'circuit', 1).distance).toBe(2);
  });

  it('corrects common misspellings from search logs', () => {
    expect(found('blast furnance').matches.map((match) => match.name)).toEqual([
      'Electric Blast Furnace',
      'Bricked Blast Furnace',
    ]);
    expect(found('ciruits').matches.map((match) => match.name)).toEqual([
      'Basic Circuit',
      'Good Circuit',
    ]);
    expect(found('polution detec').matches.map((match) => match.name)).toEqual([
      'Pollution Detector Cover',
    ]);
    expect(found('conkreate bucket').matches.map((match) => match.name)).toEqual([
      'Concrete Bucket',
    ]);
    expect(found('circuits').corrections).toEqual([{ from: 'circuits', to: ['circuit'] }]);
    expect(found('ciruits').corrections[0]!.to[0]).toBe('circuit');
    expect(found('bomsai').matches.map((match) => match.name)).toEqual(['Bonsai Pot']);
  });

  it('reports which words were corrected', () => {
    expect(found('blast furnance').corrections).toEqual([{ from: 'furnance', to: ['furnace'] }]);
  });

  it('matches names regardless of missing spaces without reporting a correction', () => {
    expect(found('redsteel ingot')).toEqual({
      matches: [documents[2]],
      corrections: [],
    });
  });

  it('ranks the closest name placement first', () => {
    const hot = buildCatalogSearchDocument({
      id: 'i:hot',
      name: 'Hot Red Steel Ingot',
      mod: 'test',
      members: [{ id: 'i:hot', name: 'Hot Red Steel Ingot', mod: 'test' }],
    });
    const all = [hot, ...documents];
    const result = typoTolerantMatches(all, 'redsteel ingot', buildTypoIndex(all));
    expect(result.matches.map((match) => match.name)).toEqual([
      'Red Steel Ingot',
      'Hot Red Steel Ingot',
    ]);
  });

  it('offers every equally close word for ambiguous typos', () => {
    expect(correctWord('steem', index)).toEqual(expect.arrayContaining(['steel', 'steam']));
  });

  it('prefers an equally close word that keeps the first letter', () => {
    const solutions = ['Osmium Solution', 'Naquadah Solution', 'Salt Solution', 'Pollution Cover'];
    const documents = solutions.map((name, index) =>
      buildCatalogSearchDocument({
        id: `s:${index}`,
        name,
        mod: 'test',
        members: [{ id: `s:${index}`, name, mod: 'test' }],
      }),
    );
    const solutionIndex = buildTypoIndex(documents);
    expect(correctWord('polution', solutionIndex)).toEqual(['pollution', 'solution']);
    const result = typoTolerantMatches(documents, 'polution', solutionIndex);
    expect(result.matches[0]?.normalizedName).toBe('pollution cover');
  });

  it('gives up on short or distant words instead of guessing', () => {
    expect(found('xyz').matches).toEqual([]);
    expect(found('qwertyuiop').matches).toEqual([]);
  });
});
