import type { RecipeConstraints } from '../finder/recipeFinder';

/**
 * Datasets exported before 22 December 2026 listed about 1,000 items twice. An
 * item ID ends in a hash of its NBT text, and the game prints equal NBT in more
 * than one key order. Newer datasets keep one ID per item, so an old link may
 * name the other one. The list pairs the first 12 characters of both hashes.
 */
const HASHED_ITEM = /^(i:.+:\d+:)([0-9a-f]{40})$/;
let loading: Promise<string[]> | undefined;

function spellings(): Promise<string[]> {
  loading ??= import('../generated/item-spellings.json').then(({ default: list }) => list);
  // A failed download must not disable old links until the next reload.
  loading.catch(() => (loading = undefined));
  return loading;
}

/** The other IDs of the same item among a dataset's goods. */
export async function otherItemIds(
  id: string,
  goods: ReadonlyMap<string, unknown>,
): Promise<string[]> {
  const match = HASHED_ITEM.exec(id);
  if (!match) return [];
  const [, item, hash] = match as unknown as [string, string, string];
  const pairs = await spellings().catch(() => []);
  const others = pairs
    .map((pair) => pair.split(' '))
    .filter((pair) => pair.includes(hash.slice(0, 12)))
    .flatMap((pair) => pair.map((prefix) => item + prefix));
  if (!others.length) return [];
  return [...goods.keys()].filter(
    (known) => known !== id && others.some((other) => known.startsWith(other)),
  );
}

/** The dataset's ID for a linked item, or the same ID when it has no other. */
export async function resolveItemId(
  id: string,
  goods: ReadonlyMap<string, unknown>,
): Promise<string> {
  return goods.has(id) ? id : ((await otherItemIds(id, goods))[0] ?? id);
}

/** The same constraints when nothing in them has another ID. */
export async function resolveConstraints(
  constraints: RecipeConstraints,
  goods: ReadonlyMap<string, unknown>,
): Promise<RecipeConstraints> {
  const resolve = (ids: string[]) => Promise.all(ids.map((id) => resolveItemId(id, goods)));
  const inputs = await resolve(constraints.inputs);
  const outputs = await resolve(constraints.outputs);
  const through = constraints.through && (await resolveItemId(constraints.through, goods));
  const same = (now: string[], before: string[]) => now.every((id, index) => id === before[index]);
  return same(inputs, constraints.inputs) &&
    same(outputs, constraints.outputs) &&
    through === constraints.through
    ? constraints
    : {
        inputs: [...new Set(inputs)],
        outputs: [...new Set(outputs)],
        ...(through ? { through } : {}),
      };
}
