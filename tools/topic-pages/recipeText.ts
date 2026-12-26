/** Puts recipes into words. The numbers come from `materializeRecipe`, as in the app. */
import type { PackedRecipe } from '../../src/lib/dataset/datasetSchema';
import { materializeRecipe } from '../../src/lib/recipes/recipeMaterialization';
import { ingredientTooltipNotes } from '../../src/lib/recipes/recipePresentation';
import { applyFrontendPresentation } from '../../src/lib/recipes/recipeFrontendPresentation';
import type {
  DrawnRecipe,
  TopicContent,
  TopicIngredient,
  TopicLink,
  TopicRecipe,
} from '../../src/lib/topics/topicContent';
import { parseMinecraftCodes } from '../../src/lib/ui/minecraftText';
import type { Ingredient } from '../../src/lib/types';
import type { TopicDataset } from './dataset';

const NUMBERS = new Intl.NumberFormat('en-US', { maximumFractionDigits: 10 });
/** A Void Miner page has hundreds of outputs. */
const MOST_INGREDIENTS = 24;

/** The item to name for an ingredient, and how many differently named ones do as well. */
function shownItem(
  { names }: Pick<TopicDataset, 'names'>,
  { id, alternatives }: Pick<Ingredient, 'id' | 'alternatives'>,
  preferred?: ReadonlySet<string>,
): { id: string; others: number } | undefined {
  if (!alternatives) return names.has(id) ? { id, others: 0 } : undefined;
  const known = alternatives.filter((item) => names.has(item));
  const shown = known.find((item) => preferred?.has(item)) ?? known[0];
  if (shown === undefined) return undefined;
  return { id: shown, others: new Set(known.map((item) => names.get(item))).size - 1 };
}

/** The recipes that a page draws, as the app shows them. */
export async function drawnRecipes(
  { recipes, recipeShards, recipeTypes, groups, handlers, gtnhVersion }: TopicDataset,
  { showcase, sections }: Pick<TopicContent, 'showcase' | 'sections'>,
): Promise<Map<number, DrawnRecipe>> {
  const types = new Map(recipeTypes.map((type) => [type.id, type]));
  const drawn = new Map<number, DrawnRecipe>();
  const panels = sections.flatMap((section) => ('panels' in section ? section.panels : []));
  for (const { recipe: index } of [...(showcase ? [showcase.panel] : []), ...panels])
    if (!drawn.has(index)) {
      const recipe = await applyFrontendPresentation(
        materializeRecipe(recipes[index]!, 0, types, groups as never, gtnhVersion),
      );
      const { id, first } = recipeShards.findLast((shard) => shard.first <= index)!;
      const handler = handlers.handlerForRecipe(recipe);
      drawn.set(index, {
        shardId: id,
        record: index - first,
        recipe,
        ...(handler && { title: parseMinecraftCodes(handler.name).plainText }),
      });
    }
  return drawn;
}

/** Writes recipes with links from `linkTo`. */
export function recipeWriter(data: TopicDataset, linkTo: (id: string) => TopicLink) {
  const types = new Map(data.recipeTypes.map((type) => [type.id, type]));
  const groups = data.groups as Parameters<typeof materializeRecipe>[3];

  function ingredients(
    list: Ingredient[],
    output: boolean,
    preferred: ReadonlySet<string>,
  ): TopicIngredient[] {
    /** A crafting grid can hold the same item in several slots. */
    const lines = new Map<
      string,
      { ingredient: Ingredient; amount: number; line: TopicIngredient }
    >();
    for (const ingredient of list) {
      // Amounts have their own place.
      const { amount, ...unmeasured } = ingredient;
      const shown = shownItem(data, ingredient, preferred);
      if (!shown) continue;
      const notes = [
        ...(shown.others ? [`or ${shown.others} ${shown.others > 1 ? 'others' : 'other'}`] : []),
        ...ingredientTooltipNotes(amount || output ? unmeasured : ingredient, false, output).map(
          (note) => note[0]!.toLowerCase() + note.slice(1),
        ),
      ];
      const line = { goods: linkTo(shown.id), notes };
      const key = `${ingredient.id} ${notes.join()}`;
      const same = lines.get(key);
      if (same) same.amount += ingredient.amount ?? 1;
      else lines.set(key, { ingredient, amount: ingredient.amount ?? 1, line });
    }
    const written = [...lines.values()].map(({ ingredient, amount, line }) => {
      if (!amount) return line;
      const number = NUMBERS.format(amount);
      return {
        ...line,
        amount: ingredient.kind === 'fluid' ? `${number}\u00a0L` : `${number}\u00a0×`,
      };
    });
    const left = written.length - MOST_INGREDIENTS;
    return left > 1
      ? [...written.slice(0, MOST_INGREDIENTS), { goods: { name: `and ${left} more` }, notes: [] }]
      : written;
  }

  /** `preferred` items are named where others would do as well. */
  return (packed: PackedRecipe, preferred: ReadonlySet<string> = new Set()): TopicRecipe => {
    const recipe = materializeRecipe(packed, 0, types, groups, data.gtnhVersion);
    const usage = recipe.euPerTickExact ?? recipe.euPerTick;
    return {
      inputs: ingredients(recipe.inputs, false, preferred),
      outputs: ingredients(recipe.outputs, true, preferred),
      stats: [
        ...(usage ? [recipe.voltage ? `${usage} (${recipe.voltage})` : usage] : []),
        ...(recipe.amperage ? [recipe.amperage] : []),
        ...(recipe.duration ? [recipe.duration] : []),
        ...(recipe.metadata ?? []),
      ],
    };
  };
}
