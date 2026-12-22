import type { CatalogBrowseEntry, CatalogEntry } from '../types';

const ROW_COUNT = 5;
const SHOWCASE_SLOTS_PER_ROW = 20;
const MAX_SHOWCASE_SLOTS = ROW_COUNT * SHOWCASE_SLOTS_PER_ROW;
/** Icon sheets the page may download for its showcase. */
const SHEET_BUDGET_BYTES = 2_000_000;

function shuffle<T>(values: T[], random: () => number): T[] {
  for (let index = values.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [values[index], values[other]] = [values[other]!, values[index]!];
  }
  return values;
}

/** Sample families, rather than stacks, within a download budget of random icon sheets. */
export function landingShowcase(
  families: readonly CatalogBrowseEntry[],
  exactEntries: ReadonlyMap<string, CatalogEntry>,
  random: () => number = Math.random,
): CatalogBrowseEntry[][] {
  const eligible = families.filter((entry) => entry.searchable !== false);
  const sheets = new Map<string, number>();
  for (const family of eligible)
    for (const id of family.variantIds) {
      const icon = exactEntries.get(id)?.icon;
      if (icon) sheets.set(icon.url, icon.bytes ?? 0);
    }
  const selected = new Set<string>();
  let bytes = 0;
  for (const [url, size] of shuffle([...sheets], random)) {
    if (bytes >= SHEET_BUDGET_BYTES) break;
    selected.add(url);
    bytes += size;
  }
  const visibleMember = (id: string) => {
    const member = exactEntries.get(id);
    return member?.searchable !== false && member?.icon && selected.has(member.icon.url);
  };
  // Reservoir sampling gives each eligible family an equal chance without
  // copying every family and its variants just to keep a fixed sample.
  const candidates: CatalogBrowseEntry[] = [];
  let seen = 0;
  for (const family of eligible) {
    if (!family.variantIds.some(visibleMember)) continue;
    seen++;
    if (candidates.length < MAX_SHOWCASE_SLOTS) candidates.push(family);
    else {
      const slot = Math.floor(random() * seen);
      if (slot < MAX_SHOWCASE_SLOTS) candidates[slot] = family;
    }
  }
  const entries = shuffle(candidates, random).map((family) => ({
    ...family,
    variantIds: family.variantIds.filter(visibleMember),
  }));
  // Distribute small catalogues across all rows as well.
  return Array.from({ length: ROW_COUNT }, (_, row) =>
    entries.filter((_, index) => index % ROW_COUNT === row),
  );
}
