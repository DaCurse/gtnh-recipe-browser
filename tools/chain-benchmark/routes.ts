import type { ChainReference } from '../../src/lib/finder/recipeChain';
import type { ChainData } from './data';

export interface ShownStep {
  text: string;
  machine: string;
  /** What the step takes from the start or from earlier steps. */
  carried: string[];
  made: string;
  extras: string[];
}

/** A route as the app shows it: what each step carries on, makes, and also needs. */
export function describeRoute(
  data: ChainData,
  inputs: readonly string[],
  target: string,
  route: readonly ChainReference[],
): ShownStep[] {
  const node = new Map(data.graph.ids.map((id, index) => [id, index]));
  const available = new Set(inputs.map((id) => node.get(id)!));
  const recipes = route.map((reference) => data.recipe(reference));
  const supplied = (input: number) => data.members(input).filter((member) => available.has(member));
  return recipes.map((recipe, index) => {
    const [, , consumed, outputs, tools] = data.graph.recipes[recipe]!;
    const carried = consumed.filter((input) => supplied(input).length);
    const extras = consumed.filter((input) => !supplied(input).length);
    const missing = tools.filter((input) => !supplied(input).length);
    const names = carried.map((input) => data.name(supplied(input)[0]!));
    const produced = outputs.flatMap((output) => data.members(output));
    const later = new Set(
      recipes
        .slice(index + 1)
        .flatMap((next) => data.graph.recipes[next]![2].flatMap(data.members)),
    );
    const product =
      produced.find((output) => data.graph.ids[output] === target) ??
      produced.find((output) => later.has(output) && !available.has(output)) ??
      produced[0]!;
    for (const output of produced) available.add(output);
    const made = data.name(product);
    const also = [
      ...extras.map((input) => data.name(input)),
      ...missing.map((input) => `(${data.name(input)})`),
    ];
    return {
      machine: data.machine(recipe),
      carried: names,
      made,
      extras: extras.map((input) => data.name(input)),
      text: `${names.join(' & ')} –[${data.machine(recipe)}${also.length ? ` + ${also.join(', ')}` : ''}]→ ${made}`,
    };
  });
}
