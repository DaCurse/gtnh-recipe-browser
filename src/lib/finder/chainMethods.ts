/** Groups routes by the method that they follow, so that a player can compare what truly differs. */

/** Routes that share this much of the longer one are variations of one method. */
const ALIKE = 2 / 3;
/** Or this much, or this many materials, if one goes through all that the other does. */
const WITHIN = 1 / 2;
const SEVERAL = 2;
/** Unless it goes on for this many times as long after that. */
const FURTHER = 2;

export interface MethodRoute {
  /** What the route goes through, from the start to the target. */
  nodes: readonly number[];
  /** Everything that it makes and uses, on side branches too. */
  uses: readonly number[];
  /** The materials that it takes from outside and is mostly made of. */
  mains: ReadonlySet<number>;
  /** A machine that makes it a method of its own, whatever it goes through. */
  apart?: string;
}

/** What decides which method a route follows. */
interface Shape {
  nodes: readonly number[];
  /** The materials of its way, without the start and the target. */
  between: ReadonlySet<number>;
  /** The same with side branches. */
  all: ReadonlySet<number>;
  mains: ReadonlySet<number>;
  apart?: string;
}

export interface Method {
  /** The shape of its first route, which stands for it. */
  first: Shape;
  /** The materials of that way that every route of the method has. */
  common: ReadonlySet<number>;
  /** The places of its routes in the list of all. */
  routes: number[];
}

const overlap = (one: ReadonlySet<number>, other: ReadonlySet<number>) => {
  let count = 0;
  for (const material of one) if (other.has(material)) count++;
  return count;
};

/** Sorts routes into methods, in the order in which they are added. */
export class ChainMethods<Route extends object> {
  readonly found: Method[] = [];
  private readonly shapes = new Map<Route, Shape>();
  /** The method of each route, and how many of them it was compared with. */
  private readonly known = new Map<Route, { method?: Method; compared: number }>();

  constructor(
    private readonly material: Uint32Array,
    /** Whether something only says how far another thing was taken, not what a method is about. */
    private readonly passing: (node: number) => boolean,
    private readonly describe: (route: Route) => MethodRoute,
  ) {}

  private shape(route: Route): Shape {
    let shape = this.shapes.get(route);
    if (!shape) {
      const { nodes, uses, mains, apart } = this.describe(route);
      const materials = (items: readonly number[]) => {
        const result = new Set(items.map((item) => this.material[item]!));
        result.delete(this.material[nodes[0]!]!);
        result.delete(this.material[nodes.at(-1)!]!);
        return result;
      };
      shape = {
        nodes,
        between: materials(nodes),
        all: materials([...nodes, ...uses]),
        mains,
        apart,
      };
      this.shapes.set(route, shape);
    }
    return shape;
  }

  /** Whether a route is only a variation of a method. */
  private varies({ between, all, mains, apart }: Shape, { first }: Method): boolean {
    if (apart !== first.apart) return false;
    // It borrows what the method makes, so it is only the end of it.
    for (const main of mains) if (first.between.has(this.material[main]!)) return true;
    const longer = Math.max(between.size, first.between.size);
    if (!longer) return true;
    if (overlap(between, first.between) >= ALIKE * longer) return true;
    const inside = (one: ReadonlySet<number>, other: ReadonlySet<number>) =>
      one.size > 0 &&
      (one.size >= SEVERAL || one.size >= WITHIN * other.size) &&
      overlap(one, other) === one.size;
    /** Whether one goes on for so long after the other is done that only their beginning is alike. */
    const goesOn = (one: ReadonlySet<number>, other: ReadonlySet<number>) => {
      const way = [...other];
      const parted = way.indexOf([...one].at(-1)!);
      return parted >= 0 && way.length - parted - 1 > FURTHER * one.size;
    };
    return (
      (inside(first.between, all) && !goesOn(first.between, between)) ||
      (inside(between, first.all) && !goesOn(between, first.between))
    );
  }

  /** The method that a route is a variation of, if it is one of those found so far. */
  of(route: Route): Method | undefined {
    let known = this.known.get(route);
    if (!known) this.known.set(route, (known = { compared: 0 }));
    while (!known.method && known.compared < this.found.length) {
      const method = this.found[known.compared++]!;
      if (this.varies(this.shape(route), method)) known.method = method;
    }
    return known.method;
  }

  add(route: Route, index: number) {
    const method = this.of(route);
    const shape = this.shape(route);
    if (!method) {
      this.found.push({ first: shape, common: shape.between, routes: [index] });
      return;
    }
    method.routes.push(index);
    const kept = [...method.common].filter((material) => shape.all.has(material));
    if (kept.length) method.common = new Set(kept);
  }

  /** Puts a method before all others, and its first route before all routes. Returns where that was. */
  lead(index: number): number {
    const [method] = this.found.splice(index, 1) as [Method];
    this.found.unshift(method);
    const first = method.routes[0]!;
    for (const one of this.found)
      one.routes = one.routes.map((route) =>
        route === first ? 0 : route < first ? route + 1 : route,
      );
    return first;
  }

  /**
   * What tells each method from the others: what fewest of them go through and all of its own routes
   * do, the last such thing on the way. No two methods go by the same material if that can be helped.
   */
  names(): Array<number | undefined> {
    const taken = new Set<number>();
    return this.found.map(({ first, common }) => {
      const others = (material: number) =>
        this.found.filter(({ first: { all } }) => all.has(material)).length;
      const last = new Map(first.nodes.map((node) => [this.material[node]!, node]));
      const options = [...last]
        .filter(([material]) => common.has(material))
        .reverse()
        .map(([material, node]) => ({
          material,
          node,
          rank: others(material) + (this.passing(node) ? 0.5 : 0),
        }))
        .sort((one, other) => one.rank - other.rank);
      const option = options.find(({ material }) => !taken.has(material)) ?? options[0];
      if (option) taken.add(option.material);
      return option?.node;
    });
  }
}
