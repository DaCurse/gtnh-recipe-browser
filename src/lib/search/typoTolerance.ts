import type { CatalogSearchDocument } from './catalogSearch';

/**
 * Typo-tolerant fallback for plain name searches that found nothing.
 *
 * It never runs when a search already has results, so ordinary searches keep their cost.
 * Two passes, both over item names only:
 * 1. Space-insensitive: "redsteel ingot" matches "Red Steel Ingot".
 * 2. Per-word edit distance against the distinct words of all names. Each unknown query
 *    word is replaced by its closest name words (optimal string alignment distance, so a
 *    swapped pair of letters counts once). A word may also match the start of a longer
 *    name word, so a typo in a half-typed final word still finds results.
 */

export interface TypoCorrection {
  /** The query word as typed (normalized). */
  from: string;
  /** Name words used in its place, most common first. */
  to: string[];
}

export interface TypoIndex {
  /** Distinct name words, most frequent first. */
  words: string[];
  /** Each word's number of documents, aligned with `words`. */
  counts: Uint32Array;
}

export interface TypoResult {
  matches: CatalogSearchDocument[];
  corrections: TypoCorrection[];
}

const MAX_CANDIDATES = 6;

export function allowedTypos(word: string): number {
  if (word.length < 4) return 0;
  return word.length < 8 ? 1 : 2;
}

export function buildTypoIndex(documents: readonly CatalogSearchDocument[]): TypoIndex {
  const frequency = new Map<string, number>();
  for (const document of documents) {
    const seen = new Set<string>();
    for (const member of document.members) {
      for (const word of member.normalizedName.split(' ')) if (word) seen.add(word);
    }
    for (const word of seen) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  }
  const sorted = [...frequency].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return {
    words: sorted.map(([word]) => word),
    counts: Uint32Array.from(sorted, ([, count]) => count),
  };
}

/**
 * Optimal string alignment distance between `query` and the closest prefix of `word`,
 * or `limit + 1` once it is certain to exceed `limit`. Also reports whether that best
 * distance is reached by the whole word rather than a shorter prefix.
 */
export function prefixDistance(
  query: string,
  word: string,
  limit: number,
): { distance: number; whole: boolean } {
  const m = query.length;
  const over = { distance: limit + 1, whole: false };
  if (word.length < m - limit) return over;
  let beforePrevious = new Uint16Array(m + 1);
  let previous = new Uint16Array(m + 1);
  let current = new Uint16Array(m + 1);
  for (let i = 0; i <= m; i++) previous[i] = i;
  let best = previous[m]!;
  let wholeDistance = word.length === 0 ? best : limit + 1;
  for (let j = 1; j <= word.length; j++) {
    const character = word[j - 1]!;
    current[0] = j;
    let rowMinimum = current[0]!;
    for (let i = 1; i <= m; i++) {
      const cost = query[i - 1] === character ? 0 : 1;
      let value = Math.min(previous[i]! + 1, current[i - 1]! + 1, previous[i - 1]! + cost);
      if (i > 1 && j > 1 && query[i - 1] === word[j - 2] && query[i - 2] === character) {
        value = Math.min(value, beforePrevious[i - 2]! + 1);
      }
      current[i] = value;
      if (value < rowMinimum) rowMinimum = value;
    }
    if (current[m]! < best) best = current[m]!;
    if (j === word.length) wholeDistance = current[m]!;
    // Distances along a row never fall in later rows, so stop once all exceed the limit.
    if (rowMinimum > limit) break;
    [beforePrevious, previous, current] = [previous, current, beforePrevious];
  }
  if (best > limit) return over;
  return { distance: best, whole: wholeDistance === best };
}

function knownWord(word: string, index: TypoIndex): boolean {
  return index.words.some((candidate) => candidate.includes(word));
}

/** Closest name words for one query word, or undefined when nothing is close enough. */
export function correctWord(word: string, index: TypoIndex): string[] | undefined {
  return closestWords(word, index)?.words;
}

function closestWords(
  word: string,
  index: TypoIndex,
): { words: string[]; distance: number } | undefined {
  const limit = allowedTypos(word);
  if (limit === 0) return undefined;
  let bestDistance = limit + 1;
  let found: Array<{ word: string; whole: boolean; order: number }> = [];
  for (let order = 0; order < index.words.length; order++) {
    const candidate = index.words[order]!;
    const { distance, whole } = prefixDistance(word, candidate, Math.min(limit, bestDistance));
    if (distance > limit || distance > bestDistance) continue;
    if (distance < bestDistance) {
      bestDistance = distance;
      found = [];
    }
    found.push({ word: candidate, whole, order });
  }
  if (found.length === 0) return undefined;
  // Whole-word corrections before prefix completions. Typos rarely change the first
  // letter ("polution" means pollution, not solution); then the more common word.
  const sameStart = (candidate: string) => Number(candidate[0] === word[0]);
  found.sort(
    (a, b) =>
      Number(b.whole) - Number(a.whole) ||
      sameStart(b.word) - sameStart(a.word) ||
      a.order - b.order,
  );
  return {
    words: found.slice(0, MAX_CANDIDATES).map((entry) => entry.word),
    distance: bestDistance,
  };
}

/**
 * Replacements for a query word that matches no name word. Names are singular, so a
 * trailing "s" is dropped for free before looking for typos ("ciruits" → "circuit").
 */
function replacementsFor(word: string, index: TypoIndex): string[] | undefined {
  const singular = word.length >= 4 && word.endsWith('s') ? word.slice(0, -1) : undefined;
  if (singular && knownWord(singular, index)) return [singular];
  const direct = closestWords(word, index);
  const fromSingular = singular ? closestWords(singular, index) : undefined;
  if (!direct || !fromSingular) return direct?.words ?? fromSingular?.words;
  if (direct.distance !== fromSingular.distance) {
    return direct.distance < fromSingular.distance ? direct.words : fromSingular.words;
  }
  // Equally close: the singular also matches plural names, so offer it first.
  return [...new Set([...fromSingular.words, ...direct.words])].slice(0, MAX_CANDIDATES);
}

/** Lower is better: the whole name, the start of the name, the start of a later word. */
function placement(name: string, text: string): number {
  if (name === text) return 0;
  if (name.startsWith(text)) return 1;
  const index = name.indexOf(text);
  return index > 0 && name[index - 1] === ' ' ? 2 : 3;
}

function rankBy<T>(items: T[], rank: (item: T) => number, compare: (a: T, b: T) => number): T[] {
  const ranks = new Map(items.map((item) => [item, rank(item)]));
  return items.sort((a, b) => ranks.get(a)! - ranks.get(b)! || compare(a, b));
}

function compact(value: string): string {
  return value.replaceAll(' ', '');
}

/** Fallback matches for plain query text that produced no ordinary results. */
export function typoTolerantMatches(
  documents: readonly CatalogSearchDocument[],
  text: string,
  index: TypoIndex,
  compareOrder: (a: CatalogSearchDocument, b: CatalogSearchDocument) => number = () => 0,
): TypoResult {
  const compactText = compact(text);
  if (compactText.length >= 4) {
    const spaced = documents.filter((document) =>
      document.members.some((member) => compact(member.normalizedName).includes(compactText)),
    );
    if (spaced.length > 0) {
      const rank = (document: CatalogSearchDocument) =>
        Math.min(
          ...document.members.map((member) =>
            placement(compact(member.normalizedName), compactText),
          ),
        );
      return { matches: rankBy(spaced, rank, compareOrder), corrections: [] };
    }
  }

  const words = text.split(' ').filter(Boolean);
  const corrections: TypoCorrection[] = [];
  const alternatives: string[][] = [];
  for (const word of words) {
    if (knownWord(word, index)) {
      alternatives.push([word]);
      continue;
    }
    const replacements = replacementsFor(word, index);
    if (!replacements) return { matches: [], corrections: [] };
    corrections.push({ from: word, to: replacements });
    alternatives.push(replacements);
  }
  if (corrections.length === 0) return { matches: [], corrections: [] };
  const matches = documents.filter((document) =>
    document.members.some((member) =>
      alternatives.every((options) =>
        options.some((option) => member.normalizedName.includes(option)),
      ),
    ),
  );
  if (matches.length === 0) return { matches: [], corrections: [] };
  // Rank by how well the names fit the query with each word's first replacement.
  const corrected = alternatives.map((options) => options[0]).join(' ');
  const rank = (document: CatalogSearchDocument) =>
    Math.min(...document.members.map((member) => placement(member.normalizedName, corrected)));
  return { matches: rankBy(matches, rank, compareOrder), corrections };
}
