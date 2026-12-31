import { describe, expect, it } from 'vitest';
import { materialsOf, namedForms } from '../src/lib/finder/chainMaterials';
import type { ChainGraph } from '../src/lib/finder/recipeChain';
import { dictionary } from './dictionary-names';

function graphOf(groups: Record<string, string>, others: string[] = []): ChainGraph {
  const ids = [...new Set([...Object.entries(groups).flat(), ...others])];
  return {
    ids,
    recipes: [],
    shards: [],
    groups: Object.entries(groups).map(([group, item]) => [
      ids.indexOf(group),
      [ids.indexOf(item)],
    ]),
  };
}

describe('materials by their names in the ore dictionary', () => {
  it('takes for a form what many names start with', () => {
    const names = dictionary('plateDoubleIron', 'plateIron', 'ingotSteel');
    const graph = graphOf({ ...names, 'o:oddIron': 'odd', 'o:circuitBasic': 'circuit' });
    const named = namedForms(graph);
    const of = (item: string) => {
      const { form, material } = named.get(graph.ids.indexOf(item)) ?? {};
      return form && `${form} ${material}`;
    };
    expect(of('plateDoubleIron')).toBe('plateDouble Iron');
    expect(of('plateIron')).toBe('plate Iron');
    expect(of('ingotSteel')).toBe('ingot Steel');
    expect(of('odd')).toBeUndefined();
    expect(of('circuit')).toBeUndefined();
  });

  it('tells the stages of an ore from the forms of its metal', () => {
    const names = dictionary('rawOreIron', 'crushedIron', 'dustIron', 'plateIron', 'crushedLead');
    const graph = graphOf(names);
    const { family, staged, whole, ores } = materialsOf(graph);
    const same = (materials: Uint32Array, one: string, other: string) =>
      materials[graph.ids.indexOf(one)] === materials[graph.ids.indexOf(other)];
    expect(same(family, 'dustIron', 'plateIron')).toBe(true);
    expect(same(family, 'rawOreIron', 'crushedIron')).toBe(false);
    expect(same(staged, 'rawOreIron', 'crushedIron')).toBe(true);
    expect(same(staged, 'crushedIron', 'dustIron')).toBe(false);
    expect(same(whole, 'crushedIron', 'dustIron')).toBe(true);
    expect(same(whole, 'crushedIron', 'crushedLead')).toBe(false);
    expect(ores.has(graph.ids.indexOf('rawOreIron'))).toBe(true);
    expect(ores.has(graph.ids.indexOf('crushedIron'))).toBe(false);
  });

  it('takes a fuel for one however it is cracked', () => {
    const cracked = (how: string, fuel: string) => `f:gregtech:${how}steamcracked.${fuel}`;
    const fluids = [
      cracked('lightly', 'butane'),
      cracked('severely', 'butane'),
      cracked('lightly', 'propane'),
    ];
    const { family, staged } = materialsOf(graphOf({}, fluids));
    expect([...staged]).toEqual([staged[1], staged[0], staged[2]]);
    expect(staged[2]).not.toBe(staged[0]);
    expect(new Set(family).size).toBe(3);
  });
});
