import type { CatalogSearchDocument } from './catalogSearch';
import type { SearchExpression } from './searchSyntax';

/**
 * The query as plain name text, when it is nothing but ordinary words: one clause, no
 * prefixes, exclusions or wildcards. Syntax queries keep their exact NEI semantics.
 */
export function plainNameQuery(expression: Pick<SearchExpression, 'clauses'>): string | undefined {
  if (expression.clauses.length !== 1) return undefined;
  const terms = expression.clauses[0]!;
  if (terms.some((term) => term.field !== 'any' || term.negated || /[?*]/.test(term.pattern))) {
    return undefined;
  }
  const text = terms
    .map((term) => term.pattern)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text || undefined;
}

/** Lower is better: exact name, name prefix, prefix of a later word, anything else. */
const NameRelevance = { Exact: 0, Prefix: 1, WordPrefix: 2, Other: 3 } as const;
type NameRelevance = (typeof NameRelevance)[keyof typeof NameRelevance];

function relevanceOf(name: string, text: string): NameRelevance {
  if (name === text) return NameRelevance.Exact;
  if (name.startsWith(text)) return NameRelevance.Prefix;
  const index = name.indexOf(text);
  if (index > 0 && name[index - 1] === ' ') return NameRelevance.WordPrefix;
  return NameRelevance.Other;
}

/** How closely a document's names match plain query text; lower is better. */
function nameRelevance(document: CatalogSearchDocument, text: string): NameRelevance {
  let best = relevanceOf(document.normalizedName, text);
  for (const member of document.members) {
    if (best === NameRelevance.Exact) break;
    best = Math.min(best, relevanceOf(member.normalizedName, text)) as NameRelevance;
  }
  return best;
}

/**
 * Sort matches by name relevance for plain queries, then by the selected catalogue order.
 * Exact and prefix name matches come first; the selected order breaks ties.
 */
export function sortSearchMatches(
  matches: CatalogSearchDocument[],
  expression: Pick<SearchExpression, 'clauses'>,
  compareOrder: (left: CatalogSearchDocument, right: CatalogSearchDocument) => number,
): CatalogSearchDocument[] {
  const text = plainNameQuery(expression);
  if (!text) return matches.sort(compareOrder);
  const relevance = new Map(matches.map((match) => [match, nameRelevance(match, text)]));
  return matches.sort(
    (left, right) => relevance.get(left)! - relevance.get(right)! || compareOrder(left, right),
  );
}
