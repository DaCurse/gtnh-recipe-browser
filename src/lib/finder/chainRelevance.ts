import { materialsOf, pileOf, type Materials } from './chainMaterials';
import { COLLECTED, minedForms, TERRAIN } from './chainSources';
import { listAt, packLists, Queue, type Lists } from './chainLists';
import { NEVER, stagesFrom } from './chainStages';
import type { ChainGraph } from './recipeChain';

export interface ChainLinks {
  members(node: number): readonly number[];
  /** Which of them are groups. */
  groups: Uint8Array;
  /** What each recipe takes, side by side in memory, as a search goes through all of them. */
  slots: Lists;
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
  /** Any step. */
  step: 1.15,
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
const SHAPES = /:(Lathe|Fluid%20Solidifier|Cutting%20Machine|Bending%20Machine|Forming%20Press)$/;
const RECYCLES = /:gregtech:(Macerator|Arc%20Furnace|Fluid%20Extractor)$/;
/** What only melts the dust of something. */
const MELTS = /:Helioflux%20Melting%20Core$/;
const ASPECTS = /^recipeType:thaumcraft:Item%20aspects$/;

export class ChainRelevance {
  readonly links: ChainLinks;
  readonly isFluid: Uint8Array;
  /** How many recipes take an item. */
  readonly uses: Float64Array;
  readonly effort: Float64Array;
  readonly weight: Float64Array;
  readonly burden: Float64Array;
  readonly hub: Float64Array;
  readonly family: Materials['family'];
  readonly staged: Materials['staged'];
  readonly whole: Materials['whole'];
  readonly containers: Materials['containers'];
  readonly filled: Materials['filled'];
  readonly named: Materials['named'];
  readonly ores: Materials['ores'];
  private readonly contents: Materials['contents'];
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
    this.isFluid = Uint8Array.from(ids, (id) => (id.startsWith('f:') ? 1 : 0));
    const lists = ids.map((_, node) => [node]);
    const groups = new Uint8Array(size);
    for (const [group, items] of graph.groups) {
      lists[group] = items;
      groups[group] = 1;
    }
    const members = (node: number) => lists[node]!;
    this.links = {
      members,
      groups,
      slots: packLists(recipes.length, (add) =>
        recipes.forEach(([, , inputs], recipe) => inputs.forEach((input) => add(recipe, input))),
      ),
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
    const machineStages = (graph.machines ?? []).map((machine) => stages[machine] ?? 0);
    this.machineStage = Uint8Array.from(recipes, ([shard]) => machineStages[shard] ?? 0);
    const like = (pattern: RegExp) =>
      Uint8Array.from(recipes, ([shard]) => (pattern.test(graph.machines?.[shard] ?? '') ? 1 : 0));
    this.assembling = like(ASSEMBLES);
    this.shaping = like(SHAPES);
    this.mining = like(MINES);
    this.dissolving = like(ASPECTS);
    // Older downloads don't say what recycles, so there it is a guess.
    this.recycling = graph.recycling?.length ? new Uint8Array(recipes.length) : like(RECYCLES);
    for (const recipe of graph.recycling ?? []) this.recycling[recipe] = 1;
    // Up to there the tiers follow each other quickly, and saving one is not worth a longer way.
    const late = (tier: number) => (tier > MIDGAME ? tier : 0);
    this.stage = this.machineStage.map((stage, recipe) =>
      Math.max(stage, late(graph.tiers?.[recipe] ?? 0)),
    );
    this.waiting = Float64Array.from(this.stage, (stage, recipe) =>
      this.lateAt(stage, this.machineStage[recipe]),
    );
    this.chancy = Uint8Array.from(recipes, ([, , , , , chances]) => (chances ? 1 : 0));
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
      staged: this.staged,
      whole: this.whole,
      containers: this.containers,
      filled: this.filled,
      contents: this.contents,
      named: this.named,
      ores: this.ores,
    } = materialsOf(graph));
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
        weights.loss * Math.log2(pileOf(this.named.get(node))),
    );
    this.burden = this.effort.map(
      (effort) => weights.extra + weights.burden * Math.log2(Math.min(2 ** 20, effort)),
    );
  }

  /** When a player can run each recipe: once the machine is there, and the power that it takes. */
  private readonly stage: Uint8Array;
  /** The same for the machine alone, whatever power the recipe takes. */
  private readonly machineStage: Uint8Array;
  private readonly waiting: Float64Array;
  /** Which recipes give something only now and then. */
  private readonly chancy: Uint8Array;
  /** Which recipes do what, by the kind of machine. */
  private readonly assembling: Uint8Array;
  private readonly shaping: Uint8Array;
  private readonly mining: Uint8Array;
  private readonly dissolving: Uint8Array;
  private readonly recycling: Uint8Array;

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
    return this.dissolving[recipe] === 1;
  }

  /**
   * Whether a recipe takes apart what the step before put together, to get something else than what
   * it is made of. That gives back what went in, or invents what never did: a wand that takes only
   * iron to make is ground to iron and wood.
   */
  private undoes(item: number, output: number, recipe: number, before: number): boolean {
    return (
      this.recycles(recipe) &&
      this.family[item] !== this.family[output] &&
      (this.assembles(before) || this.shaping[before] === 1)
    );
  }

  /**
   * Whether a recipe takes any of several things, one of which is what the next step gives. Any
   * circuit makes a programmed one, which turns back into a plain one. That makes no circuit.
   */
  swaps(recipe: number, next: number): boolean {
    const { groupsOf, slots } = this.links;
    const groups = listAt(groupsOf, next);
    return groups.length > 0 && listAt(slots, recipe).some((slot) => groups.includes(slot));
  }

  /** Whether going on from one step to the next is possible, but hardly what anyone means. */
  tricks(item: number, output: number, recipe: number, before: number | undefined): boolean {
    return (
      before !== undefined &&
      (this.undoes(item, output, recipe, before) || this.swaps(before, output))
    );
  }

  /** Whether NEI lists a recipe as recycling. */
  recycles(recipe: number): boolean {
    return this.recycling[recipe] === 1;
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

  /** The materials that a recipe takes. A bigger machine takes the same, with or without cells. */
  needsOf(recipe: number): string {
    const taken = this.graph.recipes[recipe]![2].filter(
      (slot) => this.weight[slot] && !this.containers.has(slot),
    );
    return [...new Set(taken.map((slot) => this.whole[slot]!))].sort((a, b) => a - b).join();
  }

  private readonly forOneLine = new Map<number, boolean>();
  /**
   * Whether an item is hardly good for anything but the line that it belongs to, by how many
   * different things it turns into. The same recipe in another machine adds nothing to that, and
   * neither does packing the item into piles.
   */
  purposeMade(item: number): boolean {
    const known = this.forOneLine.get(item);
    if (known !== undefined) return known;
    const { members, consumers, groupsOf } = this.links;
    const results = new Set<string>();
    for (const node of [item, ...listAt(groupsOf, item)])
      for (const recipe of listAt(consumers, node)) {
        if (results.size > PURPOSE_MADE) break;
        // Nearly every item has aspects.
        if (this.dissolves(recipe)) continue;
        const made = this.graph.recipes[recipe]![3].flatMap(members)
          .filter((output) => !this.containers.has(output))
          .map((output) => this.family[output]!)
          .filter((material) => material !== this.family[item]);
        if (made.length) results.add([...new Set(made)].sort((one, two) => one - two).join());
      }
    const made = results.size <= PURPOSE_MADE;
    this.forOneLine.set(item, made);
    return made;
  }

  /**
   * Whether a route of purpose-made things is a line of its own: long, and without coming back to
   * what it started from before its end. An ore can be refined to its own metal, but its stages are
   * one material.
   */
  isLine(nodes: readonly number[], starts: ReadonlySet<number>): boolean {
    const materials = nodes.map((node) => this.whole[node]!);
    const left = materials.findIndex((material) => !starts.has(material));
    const end = materials.findLastIndex((material) => material !== materials.at(-1));
    return (
      new Set(materials).size >= LINE &&
      !materials.slice(left, end + 1).some((material) => starts.has(material))
    );
  }

  /**
   * The step that a route is all about: the one that turns something else into the target's
   * material. An ore already has it, and what is only ground, packed or put together isn't turned.
   */
  keyStep(steps: readonly number[], target: number): number | undefined {
    const turn = this.turnOf(steps, target, this.whole);
    if (turn === undefined || this.assembles(turn)) return;
    if (!REPACKS.test(this.machine(turn))) return turn;
  }

  /** Whether a recipe puts parts together, none of which is more to the point than another. */
  assembles(recipe: number): boolean {
    return this.assembling[recipe] === 1;
  }

  /** Whether a recipe digs something up, whatever it takes to do so. */
  mines(recipe: number): boolean {
    return this.mining[recipe] === 1;
  }

  /** The cost of getting an output that a recipe gives only now and then. */
  loss(recipe: number, output: number): number {
    if (!this.chancy[recipe]) return 0;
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
    return this.waiting[recipe]!;
  }

  /** The cost of a stage of the game, and of a machine that may come sooner than its power. */
  lateAt(stage: number, machine = stage): number {
    return weights.stage * machine + weights.late * Math.max(0, stage - MIDGAME);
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

  /** What a route costs besides coming late, which is no detour. */
  detour(steps: readonly number[], cost: number): number {
    return cost - this.lateness(steps);
  }

  /** How much a method may cost to be shown beside one that costs `first`. */
  methodLimit(first: number): number {
    return first + weights.step + first * weights.method;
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
      const { whole, ores } = this;
      // What nothing makes is simply there. A hammer head that nothing makes is not: its metal is
      // made. Neither is what only a cell of it gives.
      const made = new Set([...ores].map((ore) => whole[ore]!));
      for (const [, , inputs, outputs] of this.graph.recipes)
        for (const output of outputs)
          if (!inputs.some((slot) => whole[slot] === whole[output])) made.add(whole[output]!);
      this.due = stagesFrom(this.graph, this, (node) => (made.has(whole[node]!) ? undefined : 0));
    }
    const due = this.due[target]!;
    if (due <= MIDGAME || due >= NEVER) return;
    const whole = this.whole;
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

  /** The last stage that a route takes a player to. */
  latestOf(steps: readonly number[]): number {
    return Math.max(...steps.map((recipe) => this.stageOf(recipe)));
  }

  /**
   * Which of some routes to show first: the easiest, which is the first of them, or one that a
   * player gets to long before it. How late each of them comes counts once more for that.
   */
  leading(routes: ReadonlyArray<{ steps: readonly number[]; cost: number }>): number {
    const [easiest] = routes;
    const when = easiest ? this.latestOf(easiest.steps) : 0;
    if (!this.isLate(when)) return 0;
    const most = this.methodLimit(easiest!.cost);
    let [lead, least] = [0, Infinity];
    for (const [index, { steps, cost }] of routes.entries()) {
      const reckoned = cost + this.lateAt(this.latestOf(steps));
      if (cost <= most && reckoned < least) [lead, least] = [index, reckoned];
    }
    return lead;
  }

  /** When a player has the machine, whatever power the recipe takes. */
  machineStageOf(recipe: number): number {
    return this.machineStage[recipe]!;
  }

  /** What breaking an ore gives. */
  dugFrom(ore: number): number[] {
    const { ids } = this.graph;
    return minedForms(ids[ore]!)
      .map((form) => ids.indexOf(form))
      .filter((form) => form >= 0);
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

  /** Everything that a recipe can take. */
  inputsOf(recipe: number): number[] {
    return this.graph.recipes[recipe]![2].flatMap(this.links.members);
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
    return weights.step + weights.share * Math.log2(1 + extras / carried) + burden;
  }

  /** The cost of carrying on `carried` through a recipe that also needs `extras`. */
  step(recipe: number, carried: number, extras: number, burden: number): number {
    return this.effortOf(carried, extras, burden) + this.behind(recipe);
  }
}
