import { describe, expect, it } from 'vitest';
import {
  oreArrowRects,
  oreLineRect,
  oreSceneBounds,
  oreSlotSize,
} from '../src/lib/special/oreDiagram';

describe('native GTNH ore diagrams', () => {
  it('draws the original two-pixel routes and three-step arrowheads in every direction', () => {
    expect(oreLineRect([10, 20], [10, 40])).toEqual({ x: 9, y: 19, width: 2, height: 22 });
    expect(oreArrowRects([10, 20], [10, 40])).toEqual([
      { x: 9, y: 39, width: 2, height: 2 },
      { x: 8, y: 38, width: 4, height: 2 },
      { x: 7, y: 37, width: 6, height: 2 },
    ]);
    expect(oreArrowRects([10, 40], [10, 20])[2]).toEqual({ x: 7, y: 21, width: 6, height: 2 });
    expect(oreArrowRects([20, 10], [40, 10])[2]).toEqual({ x: 37, y: 7, width: 2, height: 6 });
    expect(oreArrowRects([40, 10], [20, 10])[2]).toEqual({ x: 21, y: 7, width: 2, height: 6 });
  });
  it('draws only the slots NEI enlarges as large ones', () => {
    const size = (key: string) => oreSlotSize({ key, pos: [0, 0], size: 26, notes: [] });
    expect(['raw-ore', 'recipe-output'].map(size)).toEqual([26, 26]);
    expect(['recipe-output-3', 'turbine-blade', 'rotor'].map(size)).toEqual([18, 18, 18]);
  });
  it('makes room for slots, lines and text past the page width', () => {
    const scene = { slots: [], paths: [], groups: [], labels: [] };
    expect(oreSceneBounds(scene)).toEqual({ width: 168, height: 20 });
    expect(
      oreSceneBounds({
        ...scene,
        slots: [{ key: 'raw-ore', pos: [200, 40], size: 26, notes: [] }],
        paths: [{ a: [200, 40], b: [200, 90], arrow: true }],
      }),
    ).toEqual({ width: 215, height: 92 });
  });
});
