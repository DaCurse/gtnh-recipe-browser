import { expect, it } from 'vitest';
import { meteorOreMaterial, meteorProducesMaterial } from '../src/lib/special/specialMatching';

it('matches GT meteor outputs across host stone variants only', () => {
  const outputs = [{ goodsId: 'i:gregtech:gt.blockores2:3035' }];
  expect(meteorOreMaterial('i:gregtech:gt.blockores2:35')).toBe(35);
  expect(meteorProducesMaterial({ outputs }, 35)).toBe(true);
  expect(meteorProducesMaterial({ outputs }, 34)).toBe(false);
  expect(meteorProducesMaterial({ outputs: [{ goodsId: 'i:other:ore:3035' }] }, 35)).toBe(false);
  expect(meteorProducesMaterial({ focus: outputs[0] }, 35)).toBe(false);
});
