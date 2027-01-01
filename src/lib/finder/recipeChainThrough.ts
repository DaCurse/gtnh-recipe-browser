import type { ChainRelevance } from './chainRelevance';
import type { ChainStart, ChainWay } from './chainSourceWays';
import type { SourceSurvey } from './chainSurvey';
import type { ChainGraph } from './recipeChain';
import { passageOf } from './recipeChainPassage';
import { findSources } from './recipeChainSources';

interface ThroughOptions {
  target: number;
  /** What every way has to go through. */
  middle: number;
  maxDepth: number;
  signal?: AbortSignal;
}

/**
 * Finds what a player can gather to make something through something else. If the best way there only
 * takes that beside, the ways are those to it, each with the rest of that way from there on.
 */
export async function sourcesThrough(
  graph: ChainGraph,
  relevance: ChainRelevance,
  survey: SourceSurvey,
  { target, middle, maxDepth, signal }: ThroughOptions,
): Promise<ChainWay[]> {
  // Taking it beside costs nothing here. A shortcut from it would keep out the best way otherwise.
  const passage = passageOf(relevance, graph.recipes, middle, [target], 0);
  const ways = await findSources(graph, relevance, survey, target, { maxDepth, signal, passage });
  const line = ways[0]?.sources[0]?.line;
  const joined = line && passage.beside(line);
  if (!joined) return ways;
  const { step, item } = joined;
  const steps = line.steps.slice(step);
  const nodes = line.nodes.slice(step + 1);
  const goingOn = (source: ChainStart): ChainStart => ({
    ...source,
    line: {
      steps: [...source.line.steps, ...steps],
      nodes: [...source.line.nodes, ...nodes],
      cost: source.line.cost + line.cost,
    },
  });
  // Nobody makes water, which is at hand from the start. The route just begins with it.
  const own = survey.starts.get(item);
  if (own && !own.aside && !own.stage)
    return [{ sources: [goingOn({ ...own, line: { steps: [], nodes: [item], cost: 0 } })] }];
  const options = { maxDepth: maxDepth - steps.length, signal };
  const before =
    options.maxDepth > 0 ? await findSources(graph, relevance, survey, item, options) : [];
  const to = graph.ids[item];
  return before.length
    ? before.map((way) => ({ ...way, to, sources: way.sources.map(goingOn) }))
    : ways;
}
