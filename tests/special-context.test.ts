import { describe, expect, it } from 'vitest';
import { createSpecialContextEntry, specialContextEntry } from '../src/lib/special/specialContext';
import type { CatalogEntry } from '../src/lib/types';

const source: CatalogEntry = {
  id: 'i:test:source:0',
  name: 'Tiberium Ore',
  mod: 'Test',
  kind: 'item',
  tooltip: [],
  color: '#9a6',
  glyph: 'T',
};

describe('global special context item', () => {
  it('makes the active special category visible as a faux catalog item', () => {
    const entry = createSpecialContextEntry(
      source,
      { id: 'meteor-ritual', label: 'Meteor Rituals', serviceIconId: 'service:meteor' },
      { label: 'Meteor Rituals', goodsId: 'i:test:meteor:0' },
    );

    expect(entry).toMatchObject({
      id: 'special:meteor-ritual',
      name: 'All Meteor Rituals',
      mod: 'NEI Special Data',
      kind: 'item',
      tooltipLayout: 'compact',
    });
    expect(entry.tooltip[0]).toContain('all meteor rituals');
  });

  it('replaces the item only while a known category is browsed as a whole', () => {
    const meteor = { ...source, id: 'i:test:meteor:0', color: '#123' };
    const dataset = {
      specialViewTypes: [
        { id: 'meteor-ritual', label: 'Meteor Rituals', serviceIconId: 'service:meteor' },
      ],
      specialServiceIcons: [
        { id: 'service:meteor', label: 'Meteor Rituals', goodsId: 'i:test:meteor:0' },
      ],
      catalogEntriesById: new Map([[meteor.id, meteor]]),
    };
    expect(specialContextEntry(dataset, source, 'meteor-ritual', 'item')).toBe(source);
    expect(specialContextEntry(dataset, source, 'unknown', 'all')).toBe(source);
    expect(specialContextEntry(dataset, source, 'meteor-ritual', 'all')).toMatchObject({
      id: 'special:meteor-ritual',
      color: '#123',
    });
  });
});
