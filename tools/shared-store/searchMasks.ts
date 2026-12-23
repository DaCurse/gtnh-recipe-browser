/**
 * Upstream search masks, computed instead of stored. Same rule as
 * `gtnh@ShadowTheAge/export/Data/SearchIndex.cs`: one bit per letter, pair and
 * triple of a name.
 */
export type SearchMask = number[];

const CHARACTERS = 36;
const LETTER_BITS = 128 - CHARACTERS;
const ENTITIES: Record<string, string> = { quot: '"', lt: '<', gt: '>', amp: '&' };

function character(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 97 && code <= 122) return code - 87;
  if (code >= 65 && code <= 90) return code - 55;
  if (code >= 0x2080 && code <= 0x2089) return code - 0x2080;
  return -1;
}

export function nameMask(name: string): SearchMask {
  const text = name.replace(/&(?:#(\d+)|(quot|lt|gt|amp));/g, (_, code: string, entity: string) =>
    code ? String.fromCharCode(Number(code)) : ENTITIES[entity]!,
  );
  const mask = [0, 0, 0, 0];
  const set = (bit: number) => {
    mask[bit >> 5] = (mask[bit >> 5]! | (1 << (bit & 31))) >>> 0;
  };
  let previous = -1;
  let earlier = -1;
  for (let index = 0; index < text.length; index++) {
    const current = character(text.charCodeAt(index));
    if (current >= 0) {
      set(current + LETTER_BITS);
      if (previous >= 0) {
        set((previous * CHARACTERS + current) % LETTER_BITS);
        if (earlier >= 0)
          set(((earlier * CHARACTERS + previous) * CHARACTERS + current) % LETTER_BITS);
      }
    }
    earlier = current < 0 ? -1 : previous;
    previous = current;
  }
  return mask;
}

export function joinMasks(masks: Iterable<SearchMask>): SearchMask {
  const joined = [0, 0, 0, 0];
  for (const mask of masks)
    for (let word = 0; word < 4; word++) joined[word] = (joined[word]! | mask[word]!) >>> 0;
  return joined;
}
