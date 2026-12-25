import { getContext, setContext } from 'svelte';
import type { DatasetRepository } from '../dataset/dataset';

type MobSource = Pick<DatasetRepository, 'optionalPart'>;
const sourceContext = Symbol('mob-source');

/** Lets pages below load models from the open dataset, once they show them. */
export function provideMobSource(source: () => MobSource | null): void {
  setContext(sourceContext, source);
}

export const useMobSource = () => getContext<(() => MobSource | null) | undefined>(sourceContext);
