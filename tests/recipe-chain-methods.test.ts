import { describe, expect, it } from 'vitest';
import { ChainMethods } from '../src/lib/finder/chainMethods';

interface Route {
  /** What the route goes through, separated by spaces. */
  way: string;
  /** What side branches make. */
  side?: string;
  /** The main ingredients from outside. */
  mains?: string;
}

function methodsOf(...routes: Route[]) {
  const ids: string[] = [];
  const nodes = (text = '') =>
    text
      .split(' ')
      .filter(Boolean)
      .map((id) => {
        if (!ids.includes(id)) ids.push(id);
        return ids.indexOf(id);
      });
  const shapes = new Map(
    routes.map((route) => [
      route,
      {
        nodes: nodes(`ore ${route.way} product`),
        uses: nodes(route.side),
        mains: new Set(nodes(route.mains)),
      },
    ]),
  );
  // Crushed and purified iron are stages of one ore.
  const stage = (id: string) => /^(?:crushed|purified)(.+)/.exec(id)?.[1];
  const materials = Uint32Array.from(ids, (id) =>
    ids.findIndex((other) => (stage(other) ?? other) === (stage(id) ?? id)),
  );
  const methods = new ChainMethods<Route>(
    materials,
    (node) => stage(ids[node]!) !== undefined,
    (route) => shapes.get(route)!,
  );
  routes.forEach((route, index) => methods.add(route, index));
  const names = methods.names();
  return methods.found.map(({ routes }, index) => [ids[names[index]!], routes]);
}

describe('methods of a chain', () => {
  it('keeps apart what goes through different materials', () => {
    expect(methodsOf({ way: 'clay alumina' }, { way: 'stone bauxite' })).toEqual([
      ['alumina', [0]],
      ['bauxite', [1]],
    ]);
  });

  it('takes a route that shares most of its materials for a variation', () => {
    expect(methodsOf({ way: 'a b c' }, { way: 'a b d' }, { way: 'a d e' })).toEqual([
      ['b', [0, 1]],
      ['e', [2]],
    ]);
  });

  it('tells a route that goes on for much longer from a short one with the same beginning', () => {
    expect(methodsOf({ way: 'a b' }, { way: 'a b c d e f g' })).toHaveLength(2);
    expect(methodsOf({ way: 'a b' }, { way: 'c d e f g a b' })).toHaveLength(1);
  });

  it('takes a longer route around the same materials for a variation', () => {
    expect(methodsOf({ way: 'a b' }, { way: 'a b c d e' })).toHaveLength(1);
    expect(methodsOf({ way: 'a' }, { way: 'a b c d e' })).toHaveLength(2);
    expect(methodsOf({ way: 'a b' }, { way: 'c d e', side: 'a b' })).toHaveLength(1);
  });

  it('takes a route that borrows what a method makes for the end of it', () => {
    expect(methodsOf({ way: 'solution' }, { way: 'dust', mains: 'solution' })).toHaveLength(1);
  });

  it('lists the direct way on its own and names nothing for it', () => {
    expect(methodsOf({ way: '' }, { way: 'solution' })).toEqual([
      [undefined, [0]],
      ['solution', [1]],
    ]);
  });

  it('counts all stages of an ore as one', () => {
    expect(
      methodsOf(
        { way: 'crushedIron' },
        { way: 'crushedIron purifiedIron' },
        { way: 'crushedLead' },
      ).map(([, routes]) => routes),
    ).toEqual([[0, 1], [2]]);
  });

  it('names a method by what its variations share, and no two alike', () => {
    expect(
      methodsOf({ way: 'a b c' }, { way: 'a b d' }, { way: 'x y b' }).map(([name]) => name),
    ).toEqual(['a', 'y']);
  });

  it('names a method by what gives an ore, not by how far the ore was taken', () => {
    expect(methodsOf({ way: 'a' }, { way: 'b plasma crushedIron' }).map(([name]) => name)).toEqual([
      'a',
      'plasma',
    ]);
  });
});
