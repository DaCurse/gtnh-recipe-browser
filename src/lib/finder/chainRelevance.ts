import { wholeMaterials } from './chainMethods';
import { COLLECTED, TERRAIN } from './chainSources';
import { NEVER, stagesFrom } from './chainStages';
import type { ChainGraph } from './recipeChain';

/** Lists of numbers by node, packed into two arrays. */
export interface Lists {
  start: Uint32Array;
  items: Uint32Array;
}

export const listAt = ({ start, items }: Lists, node: number) =>
  items.subarray(start[node]!, start[node + 1]!);

export function packLists(
  size: number,
  each: (add: (node: number, item: number) => void) => void,
): Lists {
  const start = new Uint32Array(size + 1);
  each((node) => start[node + 1]!++);
  for (let node = 0; node < size; node++) start[node + 1]! += start[node]!;
  const items = new Uint32Array(start[size]!);
  const next = start.slice();
  each((node, item) => (items[next[node]!++] = item));
  return { start, items };
}

/** A binary heap of numbers with a score. */
export class Queue {
  private readonly values: number[] = [];
  private readonly scores: number[] = [];
  get size() {
    return this.values.length;
  }
  get score() {
    return this.scores[0]!;
  }
  push(value: number, score: number) {
    let child = this.values.length;
    while (child > 0) {
      const parent = (child - 1) >> 1;
      if (this.scores[parent]! <= score) break;
      this.values[child] = this.values[parent]!;
      this.scores[child] = this.scores[parent]!;
      child = parent;
    }
    this.values[child] = value;
    this.scores[child] = score;
  }
  pop(): number {
    const first = this.values[0]!;
    const value = this.values.pop()!;
    const score = this.scores.pop()!;
    const size = this.values.length;
    if (size) {
      let parent = 0;
      for (;;) {
        let child = parent * 2 + 1;
        if (child >= size) break;
        if (child + 1 < size && this.scores[child + 1]! < this.scores[child]!) child++;
        if (this.scores[child]! >= score) break;
        this.values[parent] = this.values[child]!;
        this.scores[parent] = this.scores[child]!;
        parent = child;
      }
      this.values[parent] = value;
      this.scores[parent] = score;
    }
    return first;
  }
}

export interface ChainLinks {
  members(node: number): readonly number[];
  groupsOf: Lists;
  consumers: Lists;
  producers: Lists;
  /** The recipes that take an item and nothing else. */
  processors: Lists;
}

/**
 * A route that costs this much is far-fetched, whatever its machines. Of the benchmark's questions
 * one in 40 has no cheaper route, and of pairs that have nothing to do with each other three in four.
 */
export const FAR_FETCHED = 19;
/** An item that turns into at most this many other things is made for one line. */
const PURPOSE_MADE = 3;
/** How many materials a line goes through at least, with both ends. */
const LINE = 5;

/** What makes a route less relevant, in steps: a cost of 1 is as bad as one more step. */
export const weights = {
  /** For each stage of the game that a machine is behind the first ones. */
  stage: 1,
  /** For each of those stages after the fifth, when a player has long had another way. */
  late: 2,
  /** The share of that for every further late machine: who has the last one has the others. */
  again: 0.5,
  /** Going on as something that many recipes take, each time that number doubles after 16. */
  uses: 0.35,
  /** Going on as something that many materials give, each time that number doubles after 8. */
  origins: 0.35,
  /** How much a way that no longer needs its start must save to stand beside one that does. */
  terrain: 4,
  /** What a step gives, each time it is half as much: a chance of 50%, or a pile of a dust. */
  loss: 1,
  /** Getting out of an item what never went into it: possible, but hardly what anyone means. */
  trick: 4,
  /** Ingredients from outside, each time they outweigh what the route carries. */
  share: 1,
  /** Each ingredient from outside, and each time the effort to make it doubles. */
  extra: 0.15,
  burden: 0.4,
  /** How much sooner a route uses what it would leave over. */
  idle: 1,
  /** A route whose materials were all in one shown before. */
  diverse: 4,
  /** The same way with other ingredients, for each time it was shown like that before. */
  repeat: 2,
  /** How far behind the best route a line of purpose-made intermediates is shown at most. */
  line: 0.5,
  /** Unless it costs this many times as much. */
  longer: 2.5,
  /** An ingredient from outside that weighs this many times what the route brings is the main one. */
  main: 3,
  /** How far a route may fall behind the first one, all told, until more are asked for. */
  behind: 7,
  /** Another method may at first only cost one step and this part of the first one more. */
  method: 1 / 3,
};

/**
 * Which items are forms of one material: those that recipes turn into each other and back, such as
 * an ingot, its dust and its molten form, or a fluid and a cell of it.
 */
export function materialFamilies({ ids, recipes, groups: list }: ChainGraph): {
  family: Uint32Array;
  /** What a recipe takes but doesn't put into its result: empty cells and hand tools. */
  containers: ReadonlySet<number>;
  /** What gives back a container when it is emptied. */
  filled: ReadonlySet<number>;
  /** The fluid in each cell. */
  contents: ReadonlyMap<number, number>;
} {
  const size = ids.length;
  const groups = new Map(list);
  const family = Uint32Array.from({ length: size }, (_, node) => node);
  const find = (node: number) => {
    while (family[node] !== node) node = family[node] = family[family[node]!]!;
    return node;
  };
  const key = (from: number, to: number) => from * size + to;
  const turns = new Set<number>();
  const fillings: Array<[content: number, container: number, full: number]> = [];
  const emptied = new Map<number, Set<number>>();
  const each = (node: number, visit: (item: number) => void) => {
    const items = groups.get(node);
    if (items) items.forEach(visit);
    else visit(node);
  };
  for (const [, , inputs, outputs] of recipes) {
    if (inputs.length === 1 && outputs.length === 1)
      each(inputs[0]!, (from) =>
        each(outputs[0]!, (to) => {
          if (from !== to) turns.add(key(from, to));
        }),
      );
    else if (inputs.length + outputs.length === 3 && outputs.length) {
      const [one, other] = inputs.length === 2 ? inputs : outputs;
      const fluid = ids[one!]!.startsWith('f:') ? one! : other!;
      if (!ids[fluid]!.startsWith('f:')) continue;
      const container = fluid === one ? other! : one!;
      if (inputs.length === 2) fillings.push([fluid, container, outputs[0]!]);
      else
        each(inputs[0]!, (full) => {
          const contents = emptied.get(full);
          if (contents) contents.add(key(fluid, container));
          else emptied.set(full, new Set([key(fluid, container)]));
        });
    }
  }
  // What gives back a fluid that went into it is no cell yet: hydrogen and chlorine make an acid
  // that splits up again.
  const cells = fillings.filter(([content, container, full]) =>
    emptied.get(full)?.has(key(content, container)),
  );
  const held = new Map<number, Set<number>>();
  for (const [content, container] of cells)
    if (held.has(container)) held.get(container)!.add(content);
    else held.set(container, new Set([content]));
  const containers = new Set(list.flatMap(([group]) => (HAND_TOOL.test(ids[group]!) ? group : [])));
  for (const [container, contents] of held)
    if (!ids[container]!.startsWith('f:') && contents.size >= FLUIDS_HELD)
      containers.add(container);
  // An empty cell is no form of tin: other metals make it too.
  for (const turn of turns)
    if (containers.has(Math.floor(turn / size)) || containers.has(turn % size)) turns.delete(turn);
  for (const turn of turns) {
    const from = Math.floor(turn / size);
    const to = turn % size;
    if (from < to && turns.has(key(to, from))) family[find(from)] = find(to);
  }
  // Some forms only close a loop, such as a rod that is made from an ingot and ground to dust.
  // Only single items join this way: whole materials would grow into each other.
  const alone = new Uint8Array(size).fill(1);
  for (let node = 0; node < size; node++)
    if (family[node] !== node) alone[node] = alone[find(node)] = 0;
  const into = new Set<number>();
  for (const turn of turns) {
    const from = Math.floor(turn / size);
    const to = turn % size;
    if (alone[from] && !alone[to]) into.add(key(from, find(to)));
  }
  for (const turn of turns) {
    const from = Math.floor(turn / size);
    const to = turn % size;
    if (alone[to] && !alone[from] && into.has(key(to, find(from)))) family[to] = find(from);
  }
  // GregTech numbers the forms of a material alike. A gem never comes back from its dust, but
  // going through a rod is still no other way. Ore on its way to a dust is.
  const numbered = new Map<number, number>();
  ids.forEach((id, node) => {
    const form = /^i:gregtech:gt\.metaitem\.01:(\d+)$/.exec(id)?.[1];
    if (form === undefined || +form >= 32000 || (+form >= 3000 && +form < 8000)) return;
    const first = numbered.get(+form % 1000);
    if (first === undefined) numbered.set(+form % 1000, node);
    else family[find(node)] = find(first);
  });
  // A filled cell goes with the fluid in it, not with the empty cell.
  const contents = new Map<number, number>();
  for (const [content, container, full] of cells)
    if (containers.has(container)) {
      family[find(content)] = find(full);
      contents.set(full, content);
    }
  for (let node = 0; node < size; node++) family[node] = find(node);
  for (const [group, items] of list) {
    const first = items.length ? family[items[0]!]! : group;
    family[group] = items.every((item) => family[item] === first) ? first : group;
  }
  const filled = new Set<number>();
  for (const [full, turns] of emptied)
    if ([...turns].some((turn) => containers.has(turn % size))) filled.add(full);
  return { family, containers, filled, contents };
}

const GRINDS = /:Macerator$/;
/** What gives a thing another shape, or gets it out of what it was packed in. */
const REPACKS = /:(Macerator|Packager|Unpackager|Canner|Fluid%20Canning)$/;
const MINES = /:(Space%20Mining|Void%20Miner)$/;
/** What puts an item together from parts. */
const ASSEMBLES = /Assembl|Crafting%20|Crafter|Extruder/;
/** The last stage whose machines count as the usual ones. */
const MIDGAME = 5;
/** From which stage a machine says more about a way than what goes into it. */
const NOTABLE = 2;

/** A recipe type as NEI names it. */
export const machineName = (id: string) => decodeURIComponent(id.slice(id.lastIndexOf(':') + 1));
/** A container holds at least this many fluids. */
const FLUIDS_HELD = 3;
const HAND_TOOL = /^o:craftingTool/;
/** Four small piles make a dust, or nine tiny ones. Nine nuggets make an ingot. */
const SMALL =
  /^i:(gregtech:gt\.metaitem\.01:1\d{3}$|bartworks:.*dustSmall:|miscutils:itemDustSmall)/;
const TINY =
  /^i:(gregtech:gt\.metaitem\.01:(\d{1,3}|9\d{3})$|bartworks:.*dustTiny:|miscutils:itemDustTiny|IC2:itemDustSmall:)/;
const SHAPES = /:(Lathe|Fluid%20Solidifier|Cutting%20Machine|Bending%20Machine|Forming%20Press)$/;
const RECYCLES = /:gregtech:(Macerator|Arc%20Furnace|Fluid%20Extractor)$/;
/** What veins, small ores and meteors give. */
const RAW_ORES = /blockores|metaitem\.03:5\d{3}$|oreRaw|RawOre|rawOre/;
/** What only melts the dust of something. */
const MELTS = /:Helioflux%20Melting%20Core$/;
const ASPECTS = 'recipeType:thaumcraft:Item%20aspects';

export class ChainRelevance {
  readonly links: ChainLinks;
  /** How many recipes take an item. */
  readonly uses: Float64Array;
  readonly effort: Float64Array;
  readonly weight: Float64Array;
  readonly burden: Float64Array;
  readonly hub: Float64Array;
  readonly family: Uint32Array;
  readonly containers: ReadonlySet<number>;
  readonly filled: ReadonlySet<number>;
  private readonly contents: ReadonlyMap<number, number>;
  private cells: Map<number, number[]> | undefined;
  /** The materials that lie around everywhere. */
  private readonly terrain: ReadonlySet<number>;
  /** What they are ground to, such as stone dust. Nearly every ore gives that too. */
  private readonly ground: ReadonlySet<number>;
  readonly origins: Float64Array;

  constructor(
    private readonly graph: ChainGraph,
    stages: Readonly<Record<string, number>>,
  ) {
    const { recipes, ids } = graph;
    const size = ids.length;
    const groups = new Map(graph.groups);
    const alone: number[][] = [];
    const members = (node: number) => groups.get(node) ?? (alone[node] ??= [node]);
    this.links = {
      members,
      groupsOf: packLists(size, (add) => {
        for (const [group, items] of graph.groups) for (const item of items) add(item, group);
      }),
      consumers: packLists(size, (add) =>
        recipes.forEach(([, , inputs, outputs], recipe) => {
          if (outputs.length) for (const input of inputs) add(input, recipe);
        }),
      ),
      producers: packLists(size, (add) =>
        recipes.forEach(([, , inputs, outputs], recipe) => {
          if (inputs.length) for (const output of outputs) add(output, recipe);
        }),
      ),
      processors: packLists(size, (add) =>
        recipes.forEach(([, , inputs], recipe) => {
          if (inputs.length === 1) for (const item of members(inputs[0]!)) add(item, recipe);
        }),
      ),
    };
    this.recycling = new Set(graph.recycling);
    this.machineStages = (graph.machines ?? []).map((machine) => stages[machine] ?? 0);
    // Up to there the tiers follow each other quickly, and saving one is not worth a longer way.
    const late = (tier: number) => (tier > MIDGAME ? tier : 0);
    this.stage = Uint8Array.from(recipes, ([shard], recipe) =>
      Math.max(this.machineStages[shard] ?? 0, late(graph.tiers?.[recipe] ?? 0)),
    );
    this.uses = new Float64Array(size);
    const { consumers, groupsOf } = this.links;
    const direct = (node: number) => consumers.start[node + 1]! - consumers.start[node]!;
    for (let node = 0; node < size; node++) {
      this.uses[node]! += direct(node);
      for (const group of listAt(groupsOf, node)) this.uses[node]! += direct(group);
    }
    for (const [group, items] of graph.groups)
      this.uses[group] = items.reduce((most, item) => Math.max(most, this.uses[item]!), 0);
    ({
      family: this.family,
      containers: this.containers,
      filled: this.filled,
      contents: this.contents,
    } = materialFamilies(graph));
    const family = this.family;
    this.effort = this.efforts();
    // A cell of acid is as common as the acid, though few recipes take the cell.
    const most = new Float64Array(size);
    this.uses.forEach((uses, node) => (most[family[node]!] = Math.max(most[family[node]!]!, uses)));
    this.weight = this.effort.map(
      (effort, node) => Math.min(1e6, effort) ** 0.5 / (4 + most[family[node]!]!),
    );
    // What makes a material, apart from recycling: things made from it give it back.
    const makes = new Set<number>();
    for (const [, , inputs, outputs] of recipes) {
      if (!inputs.length) continue;
      let main = inputs[0]!;
      for (const input of inputs) if (this.weight[input]! > this.weight[main]!) main = input;
      for (const output of outputs)
        if (family[main] !== family[output]) makes.add(family[main]! * size + family[output]!);
    }
    for (const [, , inputs, outputs] of recipes)
      for (const input of inputs)
        for (const output of outputs) makes.delete(family[output]! * size + family[input]!);
    this.origins = new Float64Array(size);
    for (const pair of makes) this.origins[pair % size]!++;
    this.terrain = new Set(ids.flatMap((id, node) => (TERRAIN.includes(id) ? family[node]! : [])));
    this.ground = new Set(
      recipes.flatMap(([, , inputs, outputs], recipe) =>
        GRINDS.test(this.machine(recipe)) &&
        inputs.length === 1 &&
        members(inputs[0]!).some((item) => TERRAIN.includes(ids[item]!))
          ? members(outputs[0]!).map((item) => family[item]!)
          : [],
      ),
    );
    this.hub = this.uses.map(
      (_, node) =>
        weights.uses * Math.max(0, Math.log2(1 + most[family[node]!]!) - 4) +
        weights.origins * Math.max(0, Math.log2(1 + this.origins[family[node]!]!) - 3) +
        weights.loss * Math.log2(TINY.test(ids[node]!) ? 9 : SMALL.test(ids[node]!) ? 4 : 1),
    );
    this.burden = this.effort.map(
      (effort) => weights.extra + weights.burden * Math.log2(Math.min(2 ** 20, effort)),
    );
  }

  /** When a player can run each recipe: once the machine is there, and the power that it takes. */
  private readonly stage: Uint8Array;
  /** When a player has the machine of each shard. */
  private readonly machineStages: readonly number[];
  private readonly recycling: ReadonlySet<number>;

  /** What it takes to make each item: the cheapest recipe, with everything it needs. */
  private efforts(): Float64Array {
    const { recipes, ids } = this.graph;
    const { consumers, groupsOf, members } = this.links;
    const effort = new Float64Array(ids.length).fill(Infinity);
    const made = new Uint8Array(ids.length);
    for (const [, , , outputs] of recipes)
      for (const output of outputs) for (const item of members(output)) made[item] = 1;
    const missing = Uint8Array.from(recipes, ([, , inputs]) => inputs.length);
    const total = new Float64Array(recipes.length);
    const queue = new Queue();
    const done = new Uint8Array(ids.length);
    const reach = (node: number, value: number) => {
      if (value < effort[node]!) queue.push(node, (effort[node] = value));
    };
    const finish = (recipe: number) => {
      const [, , inputs, outputs] = recipes[recipe]!;
      const value = total[recipe]! + 1.6 ** this.machineStageOf(recipe) + (inputs.length ? 0 : 3);
      for (const output of outputs) for (const item of members(output)) reach(item, value);
    };
    for (let node = 0; node < ids.length; node++)
      if (!made[node] || COLLECTED.has(ids[node]!)) reach(node, 2);
    recipes.forEach(([, , inputs], recipe) => {
      if (!inputs.length) finish(recipe);
    });
    while (queue.size) {
      const node = queue.pop();
      if (done[node]) continue;
      done[node] = 1;
      const value = effort[node]!;
      for (const group of listAt(groupsOf, node)) reach(group, value);
      for (const recipe of listAt(consumers, node)) {
        total[recipe]! += value;
        if (--missing[recipe]! === 0) finish(recipe);
      }
    }
    return effort;
  }

  /**
   * Whether a recipe takes an item apart into its aspects. Nearly every item has the common ones,
   * so a route that goes on with them no longer has to do with where it started.
   */
  dissolves(recipe: number): boolean {
    return this.machine(recipe) === ASPECTS;
  }

  /**
   * Whether a recipe takes apart what the step before put together, to get something else than what
   * it is made of. That gives back what went in, or invents what never did: a wand that takes only
   * iron to make is ground to iron and wood.
   */
  undoes(item: number, output: number, recipe: number, before: number): boolean {
    return (
      this.recycles(recipe) &&
      this.family[item] !== this.family[output] &&
      (ASSEMBLES.test(this.machine(before)) || SHAPES.test(this.machine(before)))
    );
  }

  /**
   * Whether a recipe takes any of several things, one of which is what the next step gives. Any
   * circuit makes a programmed one, which turns back into a plain one. That makes no circuit.
   */
  swaps(recipe: number, next: number): boolean {
    const { members } = this.links;
    return this.graph.recipes[recipe]![2].some(
      (slot) => slot !== next && members(slot).includes(next),
    );
  }

  /** Whether NEI lists a recipe as recycling. Older downloads don't say, so there it is a guess. */
  recycles(recipe: number): boolean {
    return this.recycling.size ? this.recycling.has(recipe) : RECYCLES.test(this.machine(recipe));
  }

  /** Whether few have a recipe's machine early, so that it says more about a way than what goes in. */
  notable(recipe: number): boolean {
    return this.machineStageOf(recipe) >= NOTABLE;
  }

  /** The last step that makes the target's material from others. Later ones only shape it. */
  turnOf(steps: readonly number[], target: number, material = this.family) {
    const { members } = this.links;
    const own = (item: number) => material[item] === material[target];
    return steps.findLast((recipe) => {
      const [, , inputs, outputs] = this.graph.recipes[recipe]!;
      return outputs.flatMap(members).some(own) && !inputs.flatMap(members).some(own);
    });
  }

  private readonly purposeCounts = new Map<number, number>();
  /**
   * How many different things an item turns into. The same recipe in another machine adds nothing
   * to that, and neither does packing the item into piles.
   */
  private purposes(item: number): number {
    const counted = this.purposeCounts.get(item);
    if (counted !== undefined) return counted;
    const { members, consumers, groupsOf } = this.links;
    const results = new Set<string>();
    for (const node of [item, ...listAt(groupsOf, item)])
      for (const recipe of listAt(consumers, node)) {
        // Nearly every item has aspects.
        if (this.dissolves(recipe)) continue;
        const made = this.graph.recipes[recipe]![3].flatMap(members)
          .filter((output) => !this.containers.has(output))
          .map((output) => this.family[output]!)
          .filter((material) => material !== this.family[item]);
        if (made.length) results.add([...new Set(made)].sort((one, two) => one - two).join());
      }
    this.purposeCounts.set(item, results.size);
    return results.size;
  }

  /** Whether an item is hardly good for anything but the line that it belongs to. */
  purposeMade(item: number): boolean {
    return this.purposes(item) <= PURPOSE_MADE;
  }

  /**
   * Whether a route of purpose-made things is a line of its own: long, and without coming back to
   * what it started from before its end. An ore can be refined to its own metal, but its stages are
   * one material.
   */
  isLine(nodes: readonly number[], starts: ReadonlySet<number>): boolean {
    const whole = this.materials();
    const materials = nodes.map((node) => whole[node]!);
    const left = materials.findIndex((material) => !starts.has(material));
    const end = materials.findLastIndex((material) => material !== materials.at(-1));
    return (
      new Set(materials).size >= LINE &&
      !materials.slice(left, end + 1).some((material) => starts.has(material))
    );
  }

  private whole: Uint32Array | undefined;
  /** The material of each item, with an ore and what it is the ore of as one. */
  materials(): Uint32Array {
    return (this.whole ??= wholeMaterials(this.graph.ids, this.family));
  }
  /**
   * The step that a route is all about: the one that turns something else into the target's
   * material. An ore already has it, and what is only ground, packed or put together isn't turned.
   */
  keyStep(steps: readonly number[], target: number): number | undefined {
    const turn = this.turnOf(steps, target, this.materials());
    if (turn === undefined || this.assembles(turn)) return;
    if (!REPACKS.test(this.machine(turn))) return turn;
  }

  /** Whether a recipe puts parts together, none of which is more to the point than another. */
  assembles(recipe: number): boolean {
    return ASSEMBLES.test(this.machine(recipe));
  }

  /** Whether a recipe digs something up, whatever it takes to do so. */
  mines(recipe: number): boolean {
    return MINES.test(this.machine(recipe));
  }

  /** The cost of getting an output that a recipe gives only now and then. */
  loss(recipe: number, output: number): number {
    const [, , , outputs, , chances] = this.graph.recipes[recipe]!;
    const chance = chances?.[outputs.indexOf(output)] ?? 1;
    return chance < 1 ? weights.loss * -Math.log2(chance) : 0;
  }

  /** Whether a route goes on as something that lies around everywhere, so its start is needless. */
  needless(materials: readonly number[], starts: ReadonlySet<number>): boolean {
    const common = [...starts].some((material) => this.terrain.has(material));
    return materials
      .slice(1, -1)
      .some(
        (material) =>
          !starts.has(material) &&
          (this.terrain.has(material) || (!common && this.ground.has(material))),
      );
  }

  /** The cost of a machine that comes late in the game, or of the power that a recipe takes. */
  behind(recipe: number): number {
    return (
      weights.stage * this.machineStageOf(recipe) +
      weights.late * Math.max(0, this.stageOf(recipe) - MIDGAME)
    );
  }

  /** The cost of a stage of the game. */
  lateAt(stage: number): number {
    return weights.stage * stage + weights.late * Math.max(0, stage - MIDGAME);
  }

  /** What the late machines of a route cost together. */
  lateness(steps: readonly number[]): number {
    let most = 0;
    let all = 0;
    for (const recipe of steps) {
      const behind = this.behind(recipe);
      most = Math.max(most, behind);
      all += behind;
    }
    return most + weights.again * (all - most);
  }

  /** How much a method may cost to be shown beside one that costs `first`. */
  methodLimit(first: number): number {
    return first + 1 + first * weights.method;
  }

  /** Whether a stage of the game comes after the usual ones. */
  isLate(stage: number): boolean {
    return stage > MIDGAME;
  }

  private due: Uint8Array | undefined;
  /**
   * Which recipes turn other things into an item in a machine that comes later than the item does, if
   * that itself comes late.
   * Who wants infinity has long left the first machines behind, and may well have the last ones.
   */
  laterFor(target: number): ((recipe: number) => boolean) | undefined {
    if (!this.due) {
      const whole = this.materials();
      const forms = new Map<number, number>();
      for (const material of whole) forms.set(material, (forms.get(material) ?? 0) + 1);
      // A hammer head of infinity that nothing makes says nothing about when a player has infinity.
      this.due = stagesFrom(this.graph, this, (node, made) =>
        made || (forms.get(whole[node]!)! > 1 && !RAW_ORES.test(this.graph.ids[node]!))
          ? undefined
          : 0,
      );
    }
    const due = this.due[target]!;
    if (due <= MIDGAME || due >= NEVER) return;
    const whole = this.materials();
    return (recipe) =>
      this.machineStageOf(recipe) > due &&
      !this.assembles(recipe) &&
      !MELTS.test(this.machine(recipe)) &&
      !this.graph.recipes[recipe]![2].some((slot) => whole[slot] === whole[target]);
  }

  /** Whether a machine only comes when a player has long had the other one. */
  outgrown(recipe: number, other: number): boolean {
    return this.stageOf(recipe) > Math.max(MIDGAME, this.stageOf(other));
  }

  stageOf(recipe: number): number {
    return this.stage[recipe]!;
  }

  /** When a player has the machine, whatever power the recipe takes. */
  machineStageOf(recipe: number): number {
    return this.machineStages[this.graph.recipes[recipe]![0]] ?? 0;
  }

  /** A fluid and the cells of it. */
  carriers(fluid: number): number[] {
    if (!this.cells) {
      this.cells = new Map();
      for (const [cell, content] of this.contents)
        this.cells.set(content, [...(this.cells.get(content) ?? [content]), cell]);
    }
    return this.cells.get(fluid) ?? [fluid];
  }

  /** An item without the cell that it may be in. */
  bare(item: number): number {
    return this.contents.get(item) ?? item;
  }

  machine(recipe: number): string {
    return this.graph.machines?.[this.graph.recipes[recipe]![0]] ?? '';
  }

  /** The cost of any recipe that takes `carried` and also needs `extras`. */
  effortOf(carried: number, extras: number, burden: number): number {
    return 1 + weights.share * Math.log2(1 + extras / carried) + burden;
  }

  /** The cost of carrying on `carried` through a recipe that also needs `extras`. */
  step(recipe: number, carried: number, extras: number, burden: number): number {
    return this.effortOf(carried, extras, burden) + this.behind(recipe);
  }
}
