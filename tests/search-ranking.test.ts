import { describe, expect, it } from 'vitest';
import {
  buildCatalogSearchDocument,
  parseCatalogSearchQuery,
} from '../src/lib/search/catalogSearch';
import { plainNameQuery, sortSearchMatches } from '../src/lib/search/searchRanking';

function document(id: string, name: string, tooltip = '') {
  return buildCatalogSearchDocument({
    id,
    name,
    mod: 'gregtech',
    members: [{ id, name, mod: 'gregtech', rawTooltip: tooltip }],
  });
}

const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);

describe('search ranking', () => {
  it('treats only ordinary words as plain name text', () => {
    expect(plainNameQuery(parseCatalogSearchQuery('  Steel   Ingot '))).toBe('steel ingot');
    expect(plainNameQuery(parseCatalogSearchQuery('@gregtech steel'))).toBeUndefined();
    expect(plainNameQuery(parseCatalogSearchQuery('steel -hot'))).toBeUndefined();
    expect(plainNameQuery(parseCatalogSearchQuery('steel | iron'))).toBeUndefined();
    expect(plainNameQuery(parseCatalogSearchQuery('st*l'))).toBeUndefined();
  });

  it('puts exact, then prefix, then word-prefix name matches before the selected order', () => {
    const matches = [
      document('a', 'Aeon Steel Ingot'),
      document('b', 'Steeleaf', 'Steel ingot substitute'),
      document('c', 'Steel Ingot Mold'),
      document('d', 'Steel Ingot'),
      document('e', 'Hot Steel Ingot'),
    ];
    const sorted = sortSearchMatches(matches, parseCatalogSearchQuery('steel ingot'), byId);
    expect(sorted.map((match) => match.name)).toEqual([
      'Steel Ingot',
      'Steel Ingot Mold',
      'Aeon Steel Ingot',
      'Hot Steel Ingot',
      'Steeleaf',
    ]);
  });

  it('keeps the selected order for syntax queries', () => {
    const matches = [document('b', 'Steel Ingot'), document('a', 'Aeon Steel Ingot')];
    const sorted = sortSearchMatches(matches, parseCatalogSearchQuery('@gregtech steel'), byId);
    expect(sorted.map((match) => match.id)).toEqual(['a', 'b']);
  });
});
