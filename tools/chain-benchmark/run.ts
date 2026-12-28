/**
 * Runs the benchmark queries and prints the routes as a player reads them, then how many of them
 * answer the player.
 *
 *   npx tsx tools/chain-benchmark/run.ts --out results.json [--split dev|holdout|guide|jump|jump-holdout|supply|supply-holdout] [--only text]
 *     [--solver other/checkout/src/lib/finder/recipeChain.ts] [--limit 10] [--jobs 4]
 *     [--weights '{"stage": 0}']
 */
import { fork } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { weights } from '../../src/lib/finder/chainRelevance';
import type { RecipeChainGraph } from '../../src/lib/finder/recipeChain';
import { accepts } from './accepts';
import { cases, type ChainCase } from './cases';
import { readChainData } from './data';
import { describeRoute, type ShownStep } from './routes';

export interface CaseResult {
  id: string;
  status: string;
  milliseconds: number;
  recipesChecked: number;
  routes: ShownStep[][];
}

const { values: args } = parseArgs({
  options: {
    out: { type: 'string' },
    split: { type: 'string' },
    only: { type: 'string' },
    solver: { type: 'string', default: 'src/lib/finder/recipeChain.ts' },
    limit: { type: 'string', default: '10' },
    jobs: { type: 'string', default: '4' },
    show: { type: 'string', default: '3' },
    part: { type: 'string' },
    /** Other weights than the solver has, to see what each does. */
    weights: { type: 'string', default: '{}' },
  },
});

const wanted = cases.filter(
  ({ id, split }) =>
    (!args.split || split === args.split) && (!args.only || id.includes(args.only)),
);

Object.assign(weights, JSON.parse(args.weights));

/** Whether a route is what the player looked for, as far as a pattern can tell. */
function answers(id: string, route: ShownStep[]): boolean {
  const [through, steps, not] = accepts[id]!;
  const text = route
    .map((step) => step.text.replace(/Crafting \((Shaped|Shapeless)\)/g, 'Craft'))
    .join('  ');
  return route.length <= steps && through.test(text) && !not?.test(text);
}

async function solve(queries: ChainCase[], report: (result: CaseResult) => void) {
  const solver = (await import(pathToFileURL(resolve(args.solver)).href)) as {
    RecipeChainGraph: typeof RecipeChainGraph;
  };
  const data = await readChainData('public');
  const graph = new solver.RecipeChainGraph(data.graph);
  // The first search prepares what all of them use.
  await graph.search([''], [''], { maxDepth: 1, allowExtras: true });
  for (const query of queries) {
    const inputs = query.from.map((name) => data.find(name));
    const target = data.find(query.to);
    let recipesChecked = 0;
    const started = performance.now();
    const [path] = await graph.search(
      inputs,
      [target],
      {
        maxDepth: query.steps ?? 12,
        allowExtras: !query.strict,
        routeLimit: Number(args.limit),
      },
      undefined,
      ({ recipes }) => (recipesChecked = recipes),
    );
    const milliseconds = Math.round(performance.now() - started);
    const routes = path!.status === 'found' ? [path!.steps, ...(path!.alternatives ?? [])] : [];
    report({
      id: query.id,
      status: path!.status,
      milliseconds,
      recipesChecked,
      routes: routes.map((route) => describeRoute(data, inputs, target, route)),
    });
  }
}

if (args.part) {
  const [part, parts] = args.part.split('/').map(Number);
  await solve(
    wanted.filter((_, index) => index % parts! === part),
    (result) => process.send!(result),
  );
  process.disconnect();
} else {
  const jobs = Math.min(Number(args.jobs), wanted.length);
  const results = new Map<string, CaseResult>();
  await Promise.all(
    Array.from(
      { length: jobs },
      (_, part) =>
        new Promise<void>((done, fail) => {
          const child = fork(fileURLToPath(import.meta.url), [
            ...process.argv.slice(2),
            '--part',
            `${part}/${jobs}`,
          ]);
          child.on('message', (result: CaseResult) => results.set(result.id, result));
          child.on('exit', (code) => (code ? fail(new Error(`Part ${part} failed`)) : done()));
        }),
    ),
  );
  const ordered = wanted.map(({ id }) => results.get(id)!);
  for (const result of ordered) {
    console.log(
      `\n## ${result.id}  [${result.status}, ${result.routes.length} routes, ${result.milliseconds} ms]`,
    );
    for (const [index, route] of result.routes.slice(0, Number(args.show)).entries())
      console.log(`${index + 1}. ${route.map(({ text }) => text).join('  ')}`);
  }
  const ranks = ordered.map(({ id, routes }) => routes.findIndex((route) => answers(id, route)));
  const within = (count: number) => ranks.filter((rank) => rank >= 0 && rank < count).length;
  const times = ordered.map(({ milliseconds }) => milliseconds).sort((one, other) => one - other);
  console.log(
    `\n${ordered.length} cases, ${ordered.filter(({ routes }) => !routes.length).length} without a route.`,
    `The answer comes first in ${within(1)}, in the first 3 in ${within(3)}.`,
    `Median ${times[times.length >> 1]} ms, slowest ${times.at(-1)} ms.`,
  );
  if (args.out) {
    await mkdir(dirname(resolve(args.out)), { recursive: true });
    await writeFile(args.out, JSON.stringify(ordered, null, 1));
  }
}
