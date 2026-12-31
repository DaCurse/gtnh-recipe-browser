import { listAt } from './chainLists';
import { weights, type ChainRelevance } from './chainRelevance';
import type { ChainGraph } from './recipeChain';

const sorted = (nodes: ReadonlySet<number>) =>
  [...nodes].sort((one, other) => one - other).join('+');

const has = (bits: Uint8Array, item: number) => (bits[item >> 3]! & (1 << (item & 7))) !== 0;

/** What a player has along a route: from the start, made on the way, or borrowed from outside. */
export class Stock {
  readonly known: Set<number>;
  readonly borrowed = new Set<number>();
  constructor(
    private readonly relevance: ChainRelevance,
    seeds: Iterable<number>,
  ) {
    this.known = new Set(seeds);
  }

  /** Adds an item, with the groups it can stand in for. */
  private add(to: Set<number>, item: number) {
    if (to.has(item)) return;
    to.add(item);
    for (const group of listAt(this.relevance.links.groupsOf, item)) to.add(group);
  }

  make(items: readonly number[]) {
    for (const item of items) if (!this.borrowed.has(item)) this.add(this.known, item);
  }

  borrow(slot: number) {
    for (const item of this.relevance.links.members(slot)) this.add(this.borrowed, item);
  }

  /** The item that fills a slot, if there is one. */
  filling(slot: number): number | undefined {
    if (!this.known.has(slot)) return;
    return this.relevance.links.members(slot).find((item) => this.known.has(item));
  }

  /** What a recipe carries on, and what it takes from outside besides, by weight and by effort. */
  weigh(slots: readonly number[]) {
    const { weight, burden } = this.relevance;
    let carried = 0;
    let heavy = 0;
    let loads = 0;
    const extras: number[] = [];
    for (const slot of slots)
      if (this.known.has(slot)) carried += weight[slot]!;
      else {
        heavy += weight[slot]!;
        extras.push(slot);
        // One more use of something that is there anyway adds nothing.
        if (!this.borrowed.has(slot)) loads += burden[slot]!;
      }
    return { carried, heavy, loads, extras };
  }
}

interface Supply {
  steps: number[];
  cost: number;
  /** The cost to compare with borrowing it. */
  worth: number;
}

/** What can be said of a route, and done with it, given what it starts with. */
export class RouteTools {
  /** How many recipes were looked at. */
  work = 0;
  readonly seeds: ReadonlySet<number>;
  private readonly recipes: ChainGraph['recipes'];
  /** What two recipes give more of than the first one takes, by their numbers. */
  private readonly gains = new Map<number, Map<number, Set<number>>>();
  /** What each ingredient becomes by itself, as bits. */
  private readonly given = new Map<number, Uint8Array>();
  private readonly made = new Map<number, Array<{ recipe: number; item: number; cost: number }>>();
  private readonly shapes = new Map<number, Array<[recipe: number, from: number]>>();

  constructor(
    private readonly graph: ChainGraph,
    private readonly relevance: ChainRelevance,
    starts: Iterable<number>,
    /** Whether the player starts with several things. */
    private readonly several: boolean,
    private readonly maxDepth: number,
  ) {
    this.recipes = graph.recipes;
    const stock = new Stock(relevance, []);
    stock.make([...starts]);
    this.seeds = stock.known;
    for (const [item, first, last] of graph.gains ?? []) {
      const pairs = this.gains.get(first) ?? new Map<number, Set<number>>();
      this.gains.set(first, pairs.set(last, (pairs.get(last) ?? new Set()).add(item)));
    }
  }

  stock() {
    return new Stock(this.relevance, this.seeds);
  }

  /** What the steps after one take, from anywhere. */
  private takenAfter(steps: readonly number[], index: number) {
    return new Set(steps.slice(index + 1).flatMap((step) => this.relevance.inputsOf(step)));
  }

  /** What a step gives that the route goes on with. */
  private usedOf(steps: readonly number[], index: number, target: number) {
    const later = this.takenAfter(steps, index);
    return this.recipes[steps[index]!]![3].filter((item) => item === target || later.has(item));
  }

  /** What the steps so far and one more give more of than they take. */
  gained(steps: readonly number[], recipe: number): number[] {
    return [...steps, recipe].flatMap((step) => [...(this.gains.get(step)?.get(recipe) ?? [])]);
  }

  /**
   * Whether the steps make more of an ingredient than the one at `index` takes. The rest comes from
   * what it was put together with, so the ingredient is more than borrowed.
   */
  private multiplies(steps: readonly number[], index: number, slot: number): boolean {
    const pairs = this.gains.get(steps[index]!);
    if (!pairs) return false;
    const { members } = this.relevance.links;
    return steps.some((last, at) => {
      const more = at >= index ? pairs.get(last) : undefined;
      return more !== undefined && members(slot).some((item) => more.has(item));
    });
  }

  /** What a step has to borrow. */
  borrowedAt(steps: readonly number[], index: number, stock: Stock): number[] {
    return this.recipes[steps[index]!]![2].filter(
      (slot) => !stock.known.has(slot) && !this.multiplies(steps, index, slot),
    );
  }

  /** The materials of some ingredients. A cell only holds one. */
  materials(slots: readonly number[]): string {
    const { containers, family } = this.relevance;
    return sorted(
      new Set(slots.filter((slot) => !containers.has(slot)).map((slot) => family[slot]!)),
    );
  }

  /**
   * What a route goes through and takes from outside. Routes that share it differ in their machines
   * or in a detour, such as a dust that becomes a rod and a dust again.
   */
  way(steps: readonly number[], target: number): string {
    const { containers, family } = this.relevance;
    const stock = this.stock();
    const turns: Array<[from: string, needs: string, to: string]> = [];
    steps.forEach((recipe, index) => {
      const [, , slots, made] = this.recipes[recipe]!;
      const from = new Set<number>();
      const extras: number[] = [];
      for (const slot of slots) {
        const item = stock.filling(slot);
        if (item === undefined) extras.push(slot);
        else if (!containers.has(item)) from.add(family[item]!);
      }
      const fresh = this.usedOf(steps, index, target).filter((item) => !stock.known.has(item));
      const to = new Set(fresh.map((item) => family[item]!));
      stock.make(made);
      const needs = this.materials(extras);
      for (const material of from) to.delete(material);
      // Cutting a block into plates takes water, but the plates are no other way.
      if (from.size && !to.size) return;
      const [start, end] = [sorted(from), sorted(to)];
      const last = turns.at(-1);
      // Out and back again, such as a long rod that is only made to be melted.
      if (last && !last[1] && !needs && last[0] === end && last[2] === start) turns.pop();
      else turns.push([start, needs, end]);
    });
    return turns.map(([from, needs, to]) => `${from}+${needs}=${to}`).join('>');
  }

  /** The ingredients of a recipe that the route has too, but in cells or out of them. */
  carriedBy(recipe: number, stock: Stock): number[] {
    const { containers, links } = this.relevance;
    return this.recipes[recipe]![2].filter(
      (slot) => !stock.known.has(slot) && !containers.has(slot),
    ).flatMap((slot) =>
      links
        .members(slot)
        .filter((item) =>
          this.relevance.carriers(this.relevance.bare(item)).some((form) => stock.known.has(form)),
        ),
    );
  }

  /** Whether two ingredients can be the same thing, in a cell or not. */
  private same(one: number, other: number): boolean {
    const { members } = this.relevance.links;
    const items = new Set(members(one).map((item) => this.relevance.bare(item)));
    return members(other).some((item) => items.has(this.relevance.bare(item)));
  }

  /**
   * The recipes that do a step of a route in another machine with the same ingredients, where one may
   * take a fluid as it is and the other one in cells. Filling and emptying those is no step of its own.
   */
  twins(steps: readonly number[], index: number, target: number): number[] {
    const { containers, links } = this.relevance;
    const needs = (recipe: number) =>
      this.recipes[recipe]![2].filter((slot) => !containers.has(slot));
    const used = this.usedOf(steps, index, target);
    const [item] = used;
    if (item === undefined) return [];
    const taken = needs(steps[index]!);
    return this.relevance
      .carriers(this.relevance.bare(item))
      .flatMap((form) => [...listAt(links.producers, form)])
      .filter((recipe) => {
        const slots = needs(recipe);
        const made = this.recipes[recipe]![3];
        return (
          slots.length === taken.length &&
          slots.every((slot) => taken.some((other) => this.same(slot, other))) &&
          taken.every((slot) => slots.some((other) => this.same(slot, other))) &&
          used.every((need) =>
            made.some((output) => (need === target ? output === need : this.same(output, need))),
          )
        );
      });
  }

  /** The route with one of its steps done by another recipe. */
  variants(
    route: { steps: number[]; cost: number },
    target: number,
  ): Array<{ steps: number[]; cost: number }> {
    const { relevance, recipes } = this;
    const stock = this.stock();
    const result: Array<{ steps: number[]; cost: number }> = [];
    route.steps.forEach((own, index) => {
      const used = this.usedOf(route.steps, index, target).filter(
        (item) => item === target || !stock.known.has(item),
      );
      const cost = (recipe: number) => {
        const { carried, heavy, loads } = stock.weigh(recipes[recipe]![2]);
        const lost = used.map((item) => relevance.loss(recipe, item));
        return carried
          ? relevance.effortOf(carried, heavy, loads) + Math.max(0, ...lost)
          : Infinity;
      };
      const [item] = used;
      if (item !== undefined)
        for (const recipe of listAt(relevance.links.producers, item)) {
          const made = recipes[recipe]![3];
          if (route.steps.includes(recipe) || !used.every((node) => made.includes(node))) continue;
          const steps = route.steps.map((step, at) => (at === index ? recipe : step));
          const total =
            route.cost +
            cost(recipe) -
            cost(own) +
            relevance.lateness(steps) -
            relevance.lateness(route.steps);
          if (total < Infinity && !this.idles(steps, target) && !this.givesBack(steps, target))
            result.push({ steps, cost: total });
        }
      stock.make(recipes[own]![3]);
    });
    return result;
  }

  /** The materials from outside that a step is mostly made of, next to what the route brings. */
  borrowedMains(steps: readonly number[]): Set<number> {
    const { weight, family, links } = this.relevance;
    const stock = this.stock();
    const mains = new Set<number>();
    for (const recipe of steps) {
      const [, , slots, made] = this.recipes[recipe]!;
      const { carried, extras } = stock.weigh(slots);
      for (const slot of extras)
        if (weight[slot]! > weights.main * carried)
          for (const item of links.members(slot)) mains.add(family[item]!);
      stock.make(made);
    }
    return mains;
  }

  /** Whether the route goes on with something that an ingredient borrowed before gives alone. */
  private givesBack(steps: readonly number[], target: number): boolean {
    const stock = this.stock();
    const extras: number[] = [];
    return steps.some((recipe, index) => {
      extras.push(...this.borrowedAt(steps, index, stock));
      const next = steps[index + 1];
      const taken = next === undefined ? [target] : this.relevance.inputsOf(next);
      const fresh = this.recipes[recipe]![3].filter((item) => !stock.known.has(item));
      stock.make(fresh);
      return fresh.some(
        (item) => taken.includes(item) && extras.some((slot) => this.becomes(slot, item)),
      );
    });
  }

  /** Whether a step makes nothing that a later one takes, or the target is there before the end. */
  idles(steps: readonly number[], target: number): boolean {
    const { members } = this.relevance.links;
    const maker = new Map<number, number>();
    const needed = new Set<number>([steps.length - 1]);
    for (const [index, recipe] of steps.entries()) {
      const [, , slots, made] = this.recipes[recipe]!;
      if (index < steps.length - 1 && made.includes(target)) return true;
      for (const slot of slots) {
        if (this.seeds.has(slot)) continue;
        const item = members(slot).find((item) => maker.has(item));
        if (item !== undefined) needed.add(maker.get(item)!);
      }
      for (const item of made) if (!maker.has(item)) maker.set(item, index);
    }
    return needed.size < steps.length;
  }

  /** The route with ingredients made from what it already has where that beats borrowing them. */
  completed(route: { steps: number[]; cost: number }) {
    const { weight, burden } = this.relevance;
    const stock = this.stock();
    const steps: number[] = [];
    let { cost } = route;
    const take = (recipe: number, later: readonly number[] = []) => {
      steps.push(recipe);
      for (const slot of this.borrowedAt([recipe, ...later], 0, stock)) stock.borrow(slot);
      stock.make(this.recipes[recipe]![3]);
    };
    route.steps.forEach((recipe, index) => {
      const slots = this.recipes[recipe]![2];
      const total = slots.reduce((sum, slot) => sum + weight[slot]!, 0);
      const later = route.steps.slice(index);
      for (const slot of slots) {
        if (stock.known.has(slot) || stock.borrowed.has(slot)) continue;
        const supply = this.supplied(slot, stock, [...steps, ...later]);
        const saved = burden[slot]! + Math.log2(total / (total - weight[slot]!));
        const room = steps.length + later.length + (supply?.steps.length ?? 0) <= this.maxDepth;
        if (!supply || !room || supply.worth > saved) continue;
        for (const step of supply.steps) take(step);
        cost += supply.cost - saved;
      }
      take(recipe, later);
    });
    return { steps, cost };
  }

  /** How to make a missing ingredient from what the route already has. */
  private supplied(slot: number, stock: Stock, steps: readonly number[]): Supply | null {
    const { relevance, recipes, seeds } = this;
    const { known, borrowed } = stock;
    const members = relevance.links.members(slot).filter((item) => !borrowed.has(item));
    // Another form of it that is there, up to three steps away.
    const reached = new Map(members.map((item): [number, number[]] => [item, []]));
    for (const [item, chain] of reached) {
      if (chain.length === 3) break;
      for (const [recipe, from] of this.shapings(item)) {
        if (reached.has(from) || steps.includes(recipe)) continue;
        const made = [recipe, ...chain];
        if (known.has(from)) {
          const cost = made.reduce((sum, step) => sum + relevance.step(step, 1, 0, 0), 0);
          return { steps: made, cost: cost * 0.5, worth: 0 };
        }
        if (!borrowed.has(from)) reached.set(from, made);
      }
    }
    let best: Supply | null = null;
    for (const { recipe, item, cost: least } of this.makings(slot)) {
      if (best && least - weights.idle >= best.worth) break;
      this.work++;
      const slots = recipes[recipe]![2];
      if (!slots.some((input) => known.has(input)) || steps.includes(recipe)) continue;
      const { carried, heavy, loads, extras } = stock.weigh(slots);
      if (extras.some((input) => this.becomes(input, item))) continue;
      // Better to use everything that the player starts with, and what steps made on the side.
      const idle = slots.some(
        (input) =>
          known.has(input) &&
          (this.several || !seeds.has(input)) &&
          !steps.some((step) => recipes[step]![2].includes(input)),
      );
      const cost = relevance.step(recipe, carried, heavy, loads);
      const worth = cost - (idle ? weights.idle : 0);
      if (!best || worth < best.worth) best = { steps: [recipe], cost, worth };
    }
    return best;
  }

  /** The recipes that make an ingredient, those that ask the least first. */
  private makings(slot: number) {
    const { links, burden } = this.relevance;
    let result = this.made.get(slot);
    if (!result) {
      result = links.members(slot).flatMap((item) =>
        [...listAt(links.producers, item)]
          .filter((recipe) => !this.relevance.dissolves(recipe))
          .map((recipe) => {
            const loads = this.recipes[recipe]![2].map((input) => burden[input]!);
            // At least one of its inputs has to be there.
            const least = loads.reduce((sum, load) => sum + load, 0) - Math.max(...loads);
            return { recipe, item, cost: this.relevance.step(recipe, 1, 0, least) };
          }),
      );
      result.sort((one, other) => one.cost - other.cost);
      this.made.set(slot, result);
    }
    return result;
  }

  /** Recipes that make an item from another form of the same material. */
  private shapings(item: number) {
    const { links, family } = this.relevance;
    let result = this.shapes.get(item);
    if (!result) {
      result = [];
      for (const recipe of listAt(links.producers, item)) {
        const slots = this.recipes[recipe]![2];
        if (slots.length === 1)
          for (const from of links.members(slots[0]!))
            if (family[from] === family[item] && from !== item) result.push([recipe, from]);
      }
      const cost = (recipe: number) => this.relevance.step(recipe, 1, 0, 0);
      result.sort(([one], [other]) => cost(one) - cost(other));
      this.shapes.set(item, result);
    }
    return result;
  }

  /** Whether an ingredient becomes an item through recipes with a single consumed input. */
  becomes(slot: number, item: number): boolean {
    const { links, family, isFluid } = this.relevance;
    let result = this.given.get(slot);
    if (!result) {
      const products = (result = new Uint8Array((this.graph.ids.length >> 3) + 1));
      const mark = (next: number) => (products[next >> 3]! |= 1 << (next & 7));
      const queue: number[] = [];
      const reach = (next: number) => {
        if (has(products, next)) return;
        mark(next);
        queue.push(next);
      };
      links.members(slot).forEach(reach);
      for (const from of queue)
        for (const recipe of listAt(links.processors, from)) {
          const made = this.recipes[recipe]![3];
          const poured = made.find((output) => isFluid[output] && family[output] === family[from]);
          // The emptied cell comes back too, but what it holds next is something else.
          for (const next of made)
            if (poured === undefined || next === poured) reach(next);
            else mark(next);
        }
      this.given.set(slot, result);
    }
    return has(result, item);
  }
}
