import { describe, expect, it } from 'vitest';
import { placeIngredient } from '../src/lib/finder/placeIngredient';

describe('putting an item of a chain on a side of the search', () => {
  it('adds to the inputs, and replaces what the chain goes through', () => {
    const asked = { inputs: ['a'], through: 'b', outputs: ['c'] };
    expect(placeIngredient(asked, 'inputs', 'x').inputs).toEqual(['a', 'x']);
    expect(placeIngredient(asked, 'through', 'x')).toEqual({ ...asked, through: 'x' });
  });
  it('adds an output only if there is an input to start from', () => {
    const asked = { inputs: ['a'], outputs: ['c'] };
    expect(placeIngredient(asked, 'outputs', 'x').outputs).toEqual(['c', 'x']);
    expect(placeIngredient({ ...asked, inputs: [] }, 'outputs', 'x').outputs).toEqual(['x']);
  });
  it('takes the item off the side it was on', () => {
    const asked = { inputs: ['a', 'b'], through: 't', outputs: ['c'] };
    expect(placeIngredient(asked, 'through', 'a')).toEqual({
      ...asked,
      inputs: ['b'],
      through: 'a',
    });
    expect(placeIngredient(asked, 'inputs', 't').through).toBeUndefined();
    expect(placeIngredient({ inputs: ['a'], outputs: ['c'] }, 'outputs', 'a')).toEqual({
      inputs: [],
      through: undefined,
      outputs: ['a'],
    });
  });
});
