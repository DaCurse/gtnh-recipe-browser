import { describe, expect, it } from 'vitest';
import { choicesByMachine, recipeOptions } from '../src/lib/finder/recipeChoices';
import type { RecipeConstraints } from '../src/lib/finder/recipeFinder';
import type { Ingredient, Recipe } from '../src/lib/types';

const item = (id: string, extra: Partial<Ingredient> = {}): Ingredient => ({
  id,
  kind: 'item',
  amount: 1,
  chance: 1,
  ...extra,
});
let order = 0;
const recipe = (
  type: string,
  inputs: Array<string | Ingredient>,
  outputs: Array<string | Ingredient>,
  neiHandlerId?: string,
): Recipe => {
  const list = (ingredients: Array<string | Ingredient>) =>
    ingredients.map((own) => (typeof own === 'string' ? item(own) : own));
  return {
    id: `r${++order}`,
    order,
    type,
    inputs: list(inputs),
    outputs: list(outputs),
    neiHandlerId,
  } as Recipe;
};
const kept = (id: string) => item(id, { amount: 0 });
const outputs = (...ids: string[]) => ({ inputs: [], outputs: ids });
const inputs = (...ids: string[]) => ({ inputs: ids, outputs: [] });
const names = (recipes: Recipe[], constraints: RecipeConstraints) =>
  choicesByMachine(recipes, constraints).map(
    ({ machine, choices }) =>
      `${machine}: ${choices
        .map(({ names, swaps }) => {
          const name = names.map(({ id }) => id).join('+');
          const near = swaps.map((swap) => swap.map(({ id }) => id).join('+')).join(',');
          return swaps.length > 1 ? `${name}[${near}]` : name;
        })
        .join(' | ')}`,
  );

describe('recipe choices', () => {
  it('puts what the game calls recycling behind what makes something', () => {
    const recycling = 'gt.recipe.category.arc_furnace_recycling';
    const recipes = [
      recipe('Arc', ['gear'], ['steel'], recycling),
      recipe('Arc', ['iron', 'oxygen'], ['steel']),
      recipe('Extractor', ['gear'], ['steel'], recycling),
      recipe('Extractor', ['wire'], ['steel'], recycling),
    ];
    expect(names(recipes, outputs('steel'))).toEqual([
      'Arc: iron | gear',
      'Extractor: gear | wire',
    ]);
  });
  it('puts every recipe in one row, one of each choice first', () => {
    const row = (recipes: Recipe[], constraints: RecipeConstraints) =>
      recipeOptions(choicesByMachine(recipes, constraints)[0]!.choices).map(
        ({ ingredients, kind, times }) =>
          [ingredients.map(({ id }) => id).join('+'), kind, times].join(' '),
      );
    const blast = [
      recipe('Blast', ['iron', 'coal'], ['steel', 'ash']),
      recipe('Blast', ['iron', 'coke'], ['steel', 'ash']),
      recipe('Blast', ['dust', 'coal'], ['steel', 'ash']),
      recipe('Blast', ['dust', 'coke'], ['steel', 'ash']),
    ];
    expect(row(blast, outputs('steel'))).toEqual([
      'coal choices 1',
      'coke choices 1',
      'coal+dust swaps 1',
      'coke+dust swaps 1',
    ]);
    // With one choice, only what is swapped tells anything.
    expect(row(blast.slice(0, 2), outputs('steel'))).toEqual(['coal swaps 1', 'coke swaps 1']);
    const cast = (times: number) =>
      recipe('Cast', [item('iron', { amount: times })], [item('steel', { amount: times })]);
    expect(row([cast(1), cast(9)], outputs('steel'))).toEqual(['iron swaps 1', 'iron batches 9']);
  });
  it('names the ingredient that tells recipes apart, and puts swapped fuel under it', () => {
    const recipes = [
      recipe('Blast', ['iron', 'coal'], ['steel', 'ash']),
      recipe('Blast', ['iron', 'charcoal'], ['steel', 'ash']),
      recipe('Blast', ['iron', 'coke'], ['steel', 'ash']),
      recipe('Blast', ['dust', 'coal'], ['steel', 'ash']),
      recipe('Blast', ['dust', 'charcoal'], ['steel', 'ash']),
      recipe('Blast', ['dust', 'coke'], ['steel', 'ash']),
      recipe('Smelter', ['wire', kept('mold')], ['steel']),
      recipe('Smelter', ['gear', kept('mold')], ['steel']),
    ];
    const [blast, smelter] = names(recipes, outputs('steel'));
    expect(blast).toBe('Blast: iron[coal,charcoal,coke] | dust[coal,charcoal,coke]');
    expect(smelter).toBe('Smelter: wire | gear');
  });

  it('keeps swaps together that leave something else behind, and names no choice after one', () => {
    const ash = item('ash', { chance: 0.5 });
    const darkAsh = item('darkAsh');
    const recipes = ['iron', 'dust'].flatMap((metal) => [
      recipe('Blast', [metal, 'coal'], ['steel', ash]),
      recipe('Blast', [metal, 'charcoal'], ['steel', ash]),
      recipe('Blast', [metal, 'coke'], ['steel', ash]),
      recipe('Blast', [metal, 'lignite'], ['steel', darkAsh]),
      recipe('Blast', [metal, 'peat'], ['steel', darkAsh]),
      recipe('Blast', [metal, 'wood'], ['steel', darkAsh]),
    ]);
    const fuels = 'coal,charcoal,coke,lignite,peat,wood';
    expect(names(recipes, outputs('steel'))[0]).toBe(`Blast: iron[${fuels}] | dust[${fuels}]`);
  });

  it('keeps recipes apart that only share an empty cell', () => {
    const recipes = ['green', 'blue', 'red', 'white'].map((fluid) =>
      recipe('Electrolyzer', [fluid, 'cell'], ['acid', `${fluid}Dust`]),
    );
    recipes.push(recipe('Electrolyzer', ['black', 'cell'], ['acid', 'greenDust']));
    expect(names(recipes, outputs('acid'))[0]).toBe(
      'Electrolyzer: green | blue | red | white | black',
    );
  });

  it('keeps recipes apart that give something else too', () => {
    const recipes = [
      recipe('Reactor', ['sodium', 'water'], ['hydrogen', 'sodiumHydroxide']),
      recipe('Reactor', ['potassium', 'water'], ['hydrogen', 'potassiumHydroxide']),
    ];
    expect(names(recipes, outputs('hydrogen'))[0]).toBe('Reactor: sodium | potassium');
  });

  it('puts recipes together that differ in nothing but a circuit', () => {
    const recipes = [
      recipe('Reactor', ['sulfur', kept('circuit1')], ['acid']),
      recipe('Reactor', ['sulfur', kept('circuit2')], ['acid']),
    ];
    expect(names(recipes, outputs('acid'))[0]).toBe('Reactor: sulfur[circuit1,circuit2]');
  });

  it('offers a larger batch of the same as another size, not as another ingredient', () => {
    const batch = (ore: string, times: number, acid = 300) =>
      recipe(
        'Reactor',
        [
          item(ore, { amount: times }),
          item('acid', { amount: acid * times }),
          kept(`circuit${times}`),
        ],
        [item('metal', { amount: 300 * times })],
      );
    const recipes = [batch('red', 9), batch('red', 1), batch('blue', 1), batch('blue', 9)];
    expect(names(recipes, outputs('metal'))).toEqual(['Reactor: acid[red,blue]']);
    const [reactor] = choicesByMachine(recipes, outputs('metal'));
    const sizes = reactor!.choices[0]!.batches.map((own) =>
      own.map(({ recipe, times }) => `${recipe.id} ${times}`),
    );
    const [redNine, redOne, blueOne, blueNine] = recipes.map(({ id }) => id);
    expect(sizes).toEqual([
      [`${redOne} 1`, `${redNine} 9`],
      [`${blueOne} 1`, `${blueNine} 9`],
    ]);
    // One that saves acid is no mere batch, and its circuit still tells it apart.
    expect(names([batch('red', 1), batch('red', 9, 200)], outputs('metal'))).toEqual([
      'Reactor: red[circuit1,circuit9]',
    ]);
  });

  it('names products when asked for uses, the main one before what comes with it', () => {
    const recipes = [
      recipe('Extruder', ['iron', kept('rodMold')], ['rod']),
      recipe('Extruder', ['iron', kept('plateMold')], ['plate']),
      recipe('Blast', ['iron', 'coal'], ['steel', 'ash']),
      recipe('Blast', ['iron', 'charcoal'], ['steel', 'ash']),
      recipe('Blast', ['iron', 'lignite'], ['steel', 'darkAsh']),
    ];
    expect(names(recipes, inputs('iron'))).toEqual([
      'Extruder: rod | plate',
      'Blast: steel+ash[coal,charcoal] | steel+darkAsh',
    ]);
  });

  it('says what sets apart two choices of the same name', () => {
    const recipes = [
      recipe('Blast', ['iron', 'coal', item('oxygen', { kind: 'fluid' })], ['steel', 'gas']),
      recipe('Blast', ['iron', 'coal'], ['steel', 'ash']),
      recipe('Reactor', ['iron', 'nitric', kept('circuit1')], ['steel', 'salt']),
      recipe('Reactor', ['iron', 'nitric', kept('circuit2')], ['steel', 'saltpeter']),
    ];
    const found = choicesByMachine(recipes, outputs('steel'));
    for (const { choices } of found)
      expect(new Set(choices.map(({ names }) => names.map(({ id }) => id).join('+'))).size).toBe(2);
    expect(found[0]!.choices.flatMap(({ names }) => names.map(({ id }) => id))).toContain('oxygen');
  });

  it('puts a sure and plain result before a chance of one and a mix', () => {
    const recipes = [
      recipe('Centrifuge', ['stone'], [item('gold', { chance: 0.1 })]),
      recipe('Centrifuge', ['alloy'], ['gold', 'silver']),
      recipe('Centrifuge', ['pile'], ['gold']),
    ];
    expect(names(recipes, outputs('gold'))[0]).toBe('Centrifuge: pile | alloy | stone');
  });

  it('counts a group that accepts the chosen item as that item', () => {
    const group = item('anyIron', { ingredientGroupId: 'ore:iron', alternatives: ['iron', 'raw'] });
    const recipes = [
      recipe('Blast', [group, 'coal'], ['steel', 'ash']),
      recipe('Blast', [group, 'charcoal'], ['steel', 'darkAsh']),
    ];
    expect(
      choicesByMachine(recipes, { inputs: ['iron'], outputs: ['steel'] })[0]!.choices.flatMap(
        ({ names }) => names.map(({ id }) => id),
      ),
    ).toEqual(['coal', 'charcoal']);
  });

  it('keeps every recipe once and leaves finished machines alone as more arrive', () => {
    const recipes = [...Array(3000).keys()].map((index) =>
      recipe(
        `Machine ${Math.floor(index / 300)}`,
        [`base${index % 40}`, `side${index % 7}`, kept(`circuit${index % 5}`)],
        ['wanted', ...(index % 3 ? [] : [`extra${index % 11}`])],
      ),
    );
    const all = choicesByMachine(recipes, outputs('wanted'));
    const reached = all.flatMap(({ choices }) => choices.flatMap(({ recipes }) => recipes));
    expect(reached.map(({ id }) => id).sort()).toEqual(recipes.map(({ id }) => id).sort());
    for (const { choices } of all)
      for (const { recipes, swaps } of choices) expect(swaps).toHaveLength(recipes.length);
    expect(choicesByMachine(recipes.slice(0, 1500), outputs('wanted'))).toEqual(all.slice(0, 5));
  });
});
