import type { ChainGraph } from './recipeChain';

/** How many materials have a form at least, such as `dustTiny` or `plate`. */
const FORMS = 12;
/** What the ore dictionary says that something is made of, if it is a common form of it. */
const MADE_OF = /^o:(?:dust|ingot|gem|rawOre)([A-Z].*)$/;
/** Forms of an ore until it is a dust. */
const ORE_FORM = /^(ore|rawOre|crushed|milled|dustImpure$|dustPure$)/;
/** Four small piles make a dust, or nine tiny ones. Nine nuggets make an ingot. */
const PILES = new Map([
  ['dustSmall', 4],
  ['dustTiny', 9],
  ['nugget', 9],
]);
/** A fuel that is cracked, whichever way. */
const CRACKED = /^f:gregtech:(?:lightly|moderately|severely)(\w+cracked\.\w+)$/;
/** A container holds at least this many fluids. */
const FLUIDS_HELD = 3;
const ORE = /^o:(ore|rawOre)[A-Z]/;
const HAND_TOOL = /^o:craftingTool/;

interface NamedForm {
  material: string;
  form: string;
  /** Whether it only says how far something was taken: an ore until it is a dust, or a cracked fuel. */
  stage: boolean;
}

/**
 * The material and the form of each item, as its name in the ore dictionary puts them together:
 * `o:dustTinyIron`. Every mod uses the same names. What a name starts with is a form if it does so
 * for many materials, so the sodium of `o:cellSodiumTungstate` is none.
 */
export function namedForms({ ids, groups }: ChainGraph): Map<number, NamedForm> {
  const materials = new Set(groups.flatMap(([group]) => MADE_OF.exec(ids[group]!)?.[1] ?? []));
  const splits = groups.map(([group]) => {
    const name = ids[group]!.startsWith('o:') ? ids[group]!.slice(2) : '';
    return [...name.matchAll(/[A-Z]/g)]
      .map(({ index }) => ({ form: name.slice(0, index), material: name.slice(index) }))
      .filter(({ form, material }) => form && materials.has(material));
  });
  const common = new Map<string, number>();
  for (const { form } of splits.flat()) common.set(form, (common.get(form) ?? 0) + 1);
  const named = new Map<number, NamedForm & { size: number }>();
  groups.forEach(([, items], index) => {
    // Of the plate of double iron and the double plate of iron, the second is the common form.
    const split = splits[index]!.findLast(({ form }) => common.get(form)! >= FORMS);
    // Any copper can be annealed copper too, which is another material.
    if (!split || /^Any[A-Z]/.test(split.material)) return;
    const stage = ORE_FORM.test(split.form);
    for (const item of items)
      // Of several names, the one that fewest others share says most.
      if (items.length < (named.get(item)?.size ?? Infinity))
        named.set(item, { ...split, stage, size: items.length });
  });
  ids.forEach((id, item) => {
    const material = CRACKED.exec(id)?.[1];
    if (material) named.set(item, { material, form: 'cracked', stage: true, size: 1 });
  });
  return named;
}

/** How many of a form make a whole one. */
export const pileOf = (named?: NamedForm) => PILES.get(named?.form ?? '') ?? 1;

export interface Materials {
  /**
   * The material of each item. Those that recipes turn into each other and back are forms of one,
   * such as an ingot, its dust and its molten form, or a fluid and a cell of it.
   */
  family: Uint32Array;
  /** The same with all stages of an ore, or of a cracked fuel, as one. */
  staged: Uint32Array;
  /** The same with an ore and what it is the ore of as one. */
  whole: Uint32Array;
  /** What a recipe takes but doesn't put into its result: empty cells and hand tools. */
  containers: ReadonlySet<number>;
  /** What gives back a container when it is emptied. */
  filled: ReadonlySet<number>;
  /** The fluid in each cell. */
  contents: ReadonlyMap<number, number>;
  named: ReadonlyMap<number, NamedForm>;
  /** What only comes out of the ground, as a block or as what that drops. */
  ores: ReadonlySet<number>;
}

export function materialsOf(graph: ChainGraph): Materials {
  const { ids, recipes, groups: list } = graph;
  const size = ids.length;
  const groups = new Map(list);
  const family = Uint32Array.from({ length: size }, (_, node) => node);
  const find = (node: number, parents = family) => {
    while (parents[node] !== node) node = parents[node] = parents[parents[node]!]!;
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
  // The ore dictionary gives the forms of a material one name. A gem never comes back from its dust,
  // but going through a rod is still no other way. Ore on its way to a dust is.
  const named = namedForms(graph);
  /** Puts everything of one name together, among what counts. */
  const join = (parents: Uint32Array<ArrayBuffer>, counts: (form: NamedForm) => boolean) => {
    const first = new Map<string, number>();
    for (const [item, form] of named) {
      if (!counts(form)) continue;
      const other = first.get(form.material);
      if (other === undefined) first.set(form.material, item);
      else parents[find(item, parents)] = find(other, parents);
    }
    return parents;
  };
  join(family, ({ stage }) => !stage);
  // A filled cell goes with the fluid in it, not with the empty cell.
  const contents = new Map<number, number>();
  for (const [content, container, full] of cells)
    if (containers.has(container)) {
      family[find(content)] = find(full);
      contents.set(full, content);
    }
  /** Names each material after one item. A group has the material that all of its items have. */
  const settle = (parents: Uint32Array<ArrayBuffer>) => {
    const result = parents.map((_, node) => find(node, parents));
    for (const [group, items] of list) {
      const first = items.length ? result[items[0]!]! : group;
      result[group] = items.every((item) => result[item] === first) ? first : group;
    }
    return result;
  };
  const filled = new Set<number>();
  for (const [full, turns] of emptied)
    if ([...turns].some((turn) => containers.has(turn % size))) filled.add(full);
  return {
    family: settle(family),
    staged: settle(join(Uint32Array.from(family), ({ stage }) => stage)),
    whole: settle(join(Uint32Array.from(family), () => true)),
    containers,
    filled,
    contents,
    named,
    ores: new Set(list.flatMap(([group, items]) => (ORE.test(ids[group]!) ? items : []))),
  };
}
